import mongoose, { Types } from "mongoose";
import { AppError } from "@/lib/api";
import { isOwnerAdmin } from "@/lib/rbac/permissions";
import { toPaise } from "@/lib/money";
import { numberingPreviewSchema, receiveSchema } from "@/lib/validation/inventory";
import { Item } from "@/models/Item";
import { Location } from "@/models/Location";
import { NumberSeries } from "@/models/NumberSeries";
import { Product } from "@/models/Product";
import { StockMovement } from "@/models/StockMovement";
import { Vendor } from "@/models/Vendor";
import { can, type Actor } from "@/server/actor";
import { assertLocation } from "@/server/scope";
import { writeAudit } from "./audit";
import { assertBinAt } from "./bins";
import { nextCode } from "./numberSeries";
import { createBillForReceipt } from "./payables";
import { acceptsVendorStock } from "./myLocations";
import { planReceiptNumbering } from "./inventoryNumbering";

export interface ReceiptResult {
  receiptRef: string;
  productId: string;
  sku: string;
  codes: string[];
}

async function assertReceivingLocation(actor: Actor, locationId: string) {
  if (!can(actor, "inventory.create")) throw new AppError("You don't have permission to receive stock", 403);
  assertLocation(actor, locationId);
  const location = await Location.findOne({ _id: locationId, active: true }).lean();
  if (!location || location.type === "online") throw new AppError("Stock can only be received at an active godown or store", 422);
  if (!isOwnerAdmin(actor.role) && !acceptsVendorStock(location)) throw new AppError("Vendor deliveries go to a designated receiving godown", 403);
}

export async function previewReceiptNumbering(actor: Actor, input: unknown) {
  const data = numberingPreviewSchema.parse(input);
  await assertReceivingLocation(actor, data.locationId);
  const { sku, codes } = await planReceiptNumbering(actor, data);
  return { sku, codes };
}

/**
 * Receive new pieces under a new or existing SKU in one transaction.
 */
export async function receiveStock(actor: Actor, input: unknown): Promise<ReceiptResult> {
  const data = receiveSchema.parse(input);
  if (data.costPrice !== null && !actor.role.confidential) throw new AppError("Purchase cost requires confidential access", 403);
  const [, vendor] = await Promise.all([
    assertReceivingLocation(actor, data.locationId),
    Vendor.findOne({ _id: data.vendorId, active: true }).lean(),
  ]);
  if (!vendor) throw new AppError("Vendor not found", 404);
  await assertBinAt(data.binId, data.locationId);

  const session = await mongoose.startSession();
  try {
    let result: ReceiptResult | null = null;
    await session.withTransaction(async () => {
      result = await writeReceipt(actor, data, session);
    });
    return result!;
  } finally {
    await session.endSession();
  }
}

type ReceiveData = ReturnType<typeof receiveSchema.parse>;

async function writeReceipt(actor: Actor, data: ReceiveData, session: mongoose.ClientSession): Promise<ReceiptResult> {
  // The receipt counter serializes concurrent receipts before looking up piece codes.
  const receiptRef = await nextCode("receipt", session);
  const unitCost = data.costPrice === null ? null : toPaise(data.costPrice);
  const plan = await planReceiptNumbering(actor, data, session);
  const { sku, codes, sequence, existing } = plan;
  if (plan.nextSku !== plan.previousSkuNext) {
    const updated = await NumberSeries.updateOne({ _id: plan.seriesId, next: plan.previousSkuNext }, { $set: { next: plan.nextSku } }, { session });
    if (!updated.matchedCount) throw new AppError("The SKU series changed. Review the preview and try again.", 409);
  }
  let product = existing;
  if ("name" in data) {
    [product] = await Product.create([{
      sku, pieceNumbering: sequence,
      name: data.name,
      category: data.category,
      hsn: data.hsn,
      mrp: toPaise(data.mrp),
      costPrice: unitCost,
      vendorId: data.vendorId,
      color: data.color,
      fabric: data.fabric,
      description: data.description,
      photoIds: data.photoIds,
      createdBy: actor.id,
    }], { session });
  } else if (existing) {
    const previous = existing.pieceNumbering?.next ?? { $exists: false };
    const updated = await Product.updateOne({ _id: existing._id, "pieceNumbering.next": previous },
      { $set: { pieceNumbering: sequence } }, { session });
    if (!updated.matchedCount) throw new AppError("The piece sequence changed. Review the preview and try again.", 409);
  }
  if (!product) throw new AppError("SKU not found. Check the existing product's SKU.", 404);
  const items = await Item.insertMany(
    codes.map((code) => ({
      code,
      productId: product._id,
      sku,
      vendorId: new Types.ObjectId(data.vendorId),
      purchaseCost: unitCost,
      locationId: new Types.ObjectId(data.locationId),
      binId: data.binId ? new Types.ObjectId(data.binId) : null,
      status: "available",
      receiptRef,
      ...(data.supplierReference ? { supplierReference: data.supplierReference } : {}),
    })),
    { session },
  );
  await StockMovement.insertMany(
    items.map((it) => ({
      itemId: it._id,
      code: it.code,
      type: "receive",
      toLocationId: it.locationId,
      toBinId: it.binId,
      toStatus: "available",
      reference: receiptRef,
      note: existing ? data.description : "",
      actorId: actor.id,
      actorName: actor.name,
    })),
    { session },
  );
  await createBillForReceipt(
    actor,
    { vendorId: data.vendorId, locationId: data.locationId, receiptRef, productId: product._id, sku, description: product.name, quantity: codes.length, unitCost },
    session,
  );
  await writeAudit(
    actor,
    { action: "stock.receive", entity: "product", entityId: String(product._id), reference: receiptRef,
      after: { sku, quantity: codes.length, numbering: data.numbering?.method ?? "automatic", supplierReference: data.supplierReference || undefined } },
    session,
  );
  return { receiptRef, productId: String(product._id), sku, codes };
}
