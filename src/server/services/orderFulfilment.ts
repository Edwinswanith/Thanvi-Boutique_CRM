import mongoose, { type ClientSession, type QueryFilter, type UpdateQuery } from "mongoose";
import { z } from "zod";
import { AppError } from "@/lib/api";
import { isBarcodeText, normalizeBarcode } from "@/lib/barcodeScan";
import {
  canFulfilOnlineOrders, OPEN_FULFILMENT_STAGES,
  type FulfilmentOrder, type FulfilmentProgress, type FulfilmentQueue,
} from "@/lib/onlineOrders";
import { Bin } from "@/models/Bin";
import { Item } from "@/models/Item";
import { Order, type OrderDoc } from "@/models/Order";
import { Product } from "@/models/Product";
import { WebListing } from "@/models/WebListing";
import { can, canAccessLocation, type Actor } from "@/server/actor";
import { writeAudit } from "./audit";
import { onlineStockLocation } from "./onlineStock";
import { transitionItems } from "./stockLedger";

type Fulfilment = NonNullable<OrderDoc["fulfilment"]>;
const orderId = z.string().uuid();

async function fulfilmentLocation(actor: Actor, session?: ClientSession) {
  const allowed = canFulfilOnlineOrders(actor) || can(actor, "orders.view");
  const location = allowed ? await onlineStockLocation(session) : null;
  if (!location || !canAccessLocation(actor, String(location._id))) {
    throw new AppError("Online orders are available to staff assigned to the fulfilment location.", 403);
  }
  return location;
}

export async function getOnlineOrderQueue(actor: Actor, options: { history?: boolean; page?: number; limit?: number } = {}): Promise<FulfilmentQueue> {
  const location = await fulfilmentLocation(actor);
  const { history = false, page = 1, limit = 25 } = options;
  const filter: QueryFilter<OrderDoc> = {
    "fulfilment.locationId": location._id,
    ...(history
      ? { $or: [{ status: "cancelled" }, { "fulfilment.stage": { $in: ["dispatched", "delivered"] } }] }
      : { status: "confirmed", "fulfilment.stage": { $in: OPEN_FULFILMENT_STAGES } }),
  };
  const [total, orders] = await Promise.all([
    Order.countDocuments(filter),
    Order.find(filter).select("number createdAt status fulfilment.stage lines.title lines.quantity")
      .sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
  ]);
  return {
    total,
    rows: orders.map((order) => ({
      id: order._id, number: order.number, createdAt: order.createdAt.toISOString(),
      title: order.lines[0]?.title ?? "Online order",
      designs: order.lines.length, pieces: order.lines.reduce((count, line) => count + line.quantity, 0),
      stage: order.fulfilment!.stage, cancelled: order.status === "cancelled",
    })),
  };
}

async function assignedOrder(actor: Actor, id: string, session?: ClientSession) {
  const location = await fulfilmentLocation(actor, session);
  if (!orderId.safeParse(id).success) throw new AppError("Online order not found", 404);
  const order = await Order.findOne({ _id: id, "fulfilment.locationId": location._id }).session(session ?? null).lean();
  if (!order?.fulfilment) throw new AppError("Online order not found", 404);
  if (!order.customer) throw new AppError("Delivery details are missing for this order. Ask a manager to check the order.", 409);
  return { order, fulfilment: order.fulfilment, location, customer: order.customer };
}

function progress(fulfilment: Fulfilment): FulfilmentProgress {
  const shipment = fulfilment.shipment;
  return {
    stage: fulfilment.stage,
    scannedCodes: fulfilment.scannedCodes ?? [],
    packedAt: fulfilment.packedAt?.toISOString() ?? null,
    packedBy: fulfilment.packedBy ?? null,
    shipment: shipment ? {
      courier: shipment.courier, tracking: shipment.tracking, notes: shipment.notes ?? "",
      dispatchedAt: shipment.dispatchedAt.toISOString(), dispatchedBy: shipment.dispatchedBy,
    } : null,
    deliveredAt: fulfilment.deliveredAt?.toISOString() ?? null,
    deliveredBy: fulfilment.deliveredBy ?? null,
  };
}

export async function getOnlineFulfilmentOrder(actor: Actor, id: string): Promise<FulfilmentOrder> {
  const { order, fulfilment, location, customer } = await assignedOrder(actor, id);
  const productIds = order.lines.map(({ productId }) => productId);
  const [pieces, products, listings] = await Promise.all([
    Item.find({ _id: { $in: order.lines.flatMap(({ itemIds }) => itemIds) } })
      .select("code sku productId orderId locationId binId status transferId").lean(),
    Product.find({ _id: { $in: productIds } }).select("sku photoIds").lean(),
    WebListing.find({ productId: { $in: productIds } }).select("productId photoIds").lean(),
  ]);
  const bins = await Bin.find({ _id: { $in: pieces.flatMap(({ binId }) => binId ? [binId] : []) } }).select("code").lean();
  const byPiece = new Map(pieces.map((piece) => [String(piece._id), piece]));
  const byProduct = new Map(products.map((product) => [String(product._id), product]));
  const byListing = new Map(listings.map((listing) => [String(listing.productId), listing]));
  const byBin = new Map(bins.map((bin) => [String(bin._id), bin.code]));
  const { name, phone, address, city, state, postalCode } = customer;
  return {
    id: order._id, number: order.number, createdAt: order.createdAt.toISOString(), location: location.name,
    cancelled: order.status === "cancelled", total: order.total, test: order.test,
    customer: { name, phone, address, city, state, postalCode },
    payment: order.paymentStatus === "test_paid" ? "Dummy payment recorded" : "Cash on delivery pending",
    lines: order.lines.map((line) => {
      const productId = String(line.productId);
      const product = byProduct.get(productId);
      const picked = line.itemIds.flatMap((itemId) => {
        const piece = byPiece.get(String(itemId));
        return piece ? [piece] : [];
      });
      return {
        productId, title: line.title, quantity: line.quantity,
        sku: product?.sku ?? picked[0]?.sku ?? "",
        photoId: byListing.get(productId)?.photoIds?.[0] ?? product?.photoIds?.[0] ?? null,
        pieces: picked.map((piece) => ({
          code: piece.code,
          bin: piece.locationId.equals(location._id) ? byBin.get(String(piece.binId)) ?? null : null,
          availableForPacking: piece.locationId.equals(location._id) && piece.orderId === order._id &&
            piece.status === "reserved" && !piece.transferId && piece.productId.equals(line.productId),
        })),
      };
    }),
    progress: progress(fulfilment),
  };
}

const operationSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("scan"), code: z.string().trim().max(80).transform(normalizeBarcode).refine(isBarcodeText, "Scan a valid piece barcode.") }),
  z.object({ action: z.literal("pack") }),
  z.object({
    action: z.literal("dispatch"),
    courier: z.string().trim().min(1, "Enter the courier name.").max(80),
    tracking: z.string().trim().min(1, "Enter the tracking or consignment number.").max(100),
    notes: z.string().trim().max(500).default(""),
  }),
  z.object({ action: z.literal("deliver") }),
]);

async function reservedPieces(order: OrderDoc, fulfilment: Fulfilment, session: ClientSession) {
  const ids = order.lines.flatMap(({ itemIds }) => itemIds);
  const pieces = await Item.find({
    _id: { $in: ids }, orderId: order._id, locationId: fulfilment.locationId, status: "reserved", transferId: null,
  }).select("code productId status locationId binId").session(session).lean();
  const products = new Map(pieces.map((piece) => [String(piece._id), String(piece.productId)]));
  const valid = order.lines.every((line) => line.itemIds.length === line.quantity &&
    line.itemIds.every((id) => products.get(String(id)) === String(line.productId)));
  if (!ids.length || pieces.length !== ids.length || !valid) {
    throw new AppError("Some pieces reserved for this order could not be matched. Ask a manager to check the stock.", 409);
  }
  return pieces;
}

async function saveProgress(
  actor: Actor, order: OrderDoc, fulfilment: Fulfilment, fields: UpdateQuery<OrderDoc>["$set"],
  action: string, after: Record<string, unknown>, session: ClientSession,
) {
  const updated = await Order.findOneAndUpdate(
    { _id: order._id, status: "confirmed", "fulfilment.stage": fulfilment.stage },
    { $set: fields }, { session, returnDocument: "after" },
  ).select("fulfilment").lean();
  if (!updated?.fulfilment) throw new AppError("The order changed. Refresh and try again.", 409);
  await writeAudit(actor, {
    action, entity: "order", entityId: order._id, reference: order.number, after,
  }, session);
  return progress(updated.fulfilment);
}

export async function updateOnlineFulfilment(actor: Actor, id: string, input: unknown): Promise<FulfilmentProgress> {
  if (!canFulfilOnlineOrders(actor)) throw new AppError("You don't have permission to fulfil online orders.", 403);
  const operation = operationSchema.parse(input);
  const session = await mongoose.startSession();
  try {
    return await session.withTransaction(async () => {
      const { order, fulfilment } = await assignedOrder(actor, id, session);
      if (order.status === "cancelled") throw new AppError("This order was cancelled.", 409);
      const { stage, scannedCodes } = fulfilment;

      if (operation.action === "scan") {
        if (stage !== "ready_to_pick" && stage !== "picking") throw new AppError("This order is past barcode verification.", 409);
        if (scannedCodes.includes(operation.code)) return progress(fulfilment);
        const pieces = await reservedPieces(order, fulfilment, session);
        if (!pieces.some(({ code }) => code === operation.code)) {
          throw new AppError("This barcode is not reserved for this order. Check the pick list.", 422);
        }
        return saveProgress(actor, order, fulfilment, {
          "fulfilment.stage": "picking", "fulfilment.scannedCodes": [...scannedCodes, operation.code],
        }, "order.scan", { code: operation.code }, session);
      }

      if (operation.action === "pack") {
        if (stage === "packed") return progress(fulfilment);
        if (stage !== "picking") throw new AppError("Verify the reserved barcodes before packing.", 409);
        const pieces = await reservedPieces(order, fulfilment, session);
        if (!pieces.every(({ code }) => scannedCodes.includes(code))) {
          throw new AppError("Scan every reserved piece before packing.", 409);
        }
        return saveProgress(actor, order, fulfilment, {
          "fulfilment.stage": "packed", "fulfilment.packedAt": new Date(), "fulfilment.packedBy": actor.name,
        }, "order.pack", { pieces: pieces.length }, session);
      }

      if (operation.action === "dispatch") {
        const { courier, tracking, notes } = operation;
        const previous = fulfilment.shipment;
        if ((stage === "dispatched" || stage === "delivered") &&
          previous?.courier === courier && previous.tracking === tracking && previous.notes === notes) return progress(fulfilment);
        if (stage !== "packed") throw new AppError("This order must be packed and awaiting dispatch.", 409);
        const pieces = await reservedPieces(order, fulfilment, session);
        if (!pieces.every(({ code }) => scannedCodes.includes(code))) {
          throw new AppError("The verified barcodes no longer match this order.", 409);
        }
        await transitionItems(actor, pieces, {
          expect: { status: "reserved", orderId: id, locationId: fulfilment.locationId },
          set: { status: "sold", binId: null },
          movement: { type: "sale", reference: order.number, note: "Online order dispatched" },
        }, session);
        return saveProgress(actor, order, fulfilment, {
          "fulfilment.stage": "dispatched",
          "fulfilment.shipment": { courier, tracking, notes, dispatchedAt: new Date(), dispatchedBy: actor.name },
        }, "order.dispatch", { courier, tracking, pieces: pieces.length }, session);
      }

      if (stage === "delivered") return progress(fulfilment);
      if (stage !== "dispatched") throw new AppError("Record the shipment before confirming delivery.", 409);
      return saveProgress(actor, order, fulfilment, {
        "fulfilment.stage": "delivered", "fulfilment.deliveredAt": new Date(), "fulfilment.deliveredBy": actor.name,
      }, "order.deliver", { stage: "delivered" }, session);
    });
  } finally {
    await session.endSession();
  }
}
