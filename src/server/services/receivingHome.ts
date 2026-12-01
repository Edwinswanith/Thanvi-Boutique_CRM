import { Types } from "mongoose";
import { startOfIstDay } from "@/lib/analytics/periods";
import { transferKind } from "@/lib/transferKind";
import type { ReceivingHomeData, ReceivingPlace, ReceivingTransfer, TodayReceipt, UnshelvedProduct } from "@/lib/receivingHome";
import { Item } from "@/models/Item";
import { Location } from "@/models/Location";
import { Product } from "@/models/Product";
import { StockMovement } from "@/models/StockMovement";
import { Transfer } from "@/models/Transfer";
import { Vendor } from "@/models/Vendor";
import { can, type Actor } from "@/server/actor";
import { assertLocation } from "@/server/scope";
import { myLocations } from "./myLocations";
import { awaitingReceipt, listTransferTasks } from "./transferQueues";
import { transferScope, transferViews, type TransferView } from "./transfers";

const ROWS = 3;
const QUEUE_LIMIT = 50;
const UNSHELVED_PRODUCTS = 3;

const place = (location: TransferView["from"]): ReceivingPlace => ({ id: location.id, code: location.code, name: location.name, type: location.type });

function toRow(transfer: TransferView, since: string, by: string): ReceivingTransfer {
  const requested = transfer.lines.reduce((total, line) => total + line.qty, 0);
  const sent = transfer.status === "in_transit";
  const kind = transferKind({ direct: transfer.direct, planned: transfer.planned });
  return {
    id: transfer.id, ref: transfer.ref, from: place(transfer.from), to: place(transfer.to), kind, since, by,
    pieces: sent ? transfer.items.length : kind === "scan" ? null : requested,
    received: transfer.items.filter((item) => item.received).length,
  };
}

/** The receiving godown this Home is about: the focused one, or the actor's vendor-receiving godown. */
async function homeLocation(actor: Actor, locationId?: string): Promise<ReceivingPlace | null> {
  const godowns = (await myLocations(actor)).filter((location) => location.type === "godown");
  const location = locationId ? godowns.find((option) => option.id === locationId)
    : godowns.find((option) => option.acceptsVendorStock) ?? (godowns.length === 1 ? godowns[0] : undefined);
  return location ? { id: location.id, code: location.code, name: location.name, type: location.type } : null;
}

/** Receipts made here today, read from the append-only receive ledger (never cost or vendor bills). */
async function receiptsToday(locationId: Types.ObjectId, now: Date): Promise<TodayReceipt[]> {
  const rows = await StockMovement.aggregate<{ _id: string; pieces: number; at: Date; itemId: Types.ObjectId }>([
    { $match: { type: "receive", toLocationId: locationId, createdAt: { $gte: startOfIstDay(now) } } },
    { $sort: { createdAt: 1 } },
    { $group: { _id: "$reference", pieces: { $sum: 1 }, at: { $first: "$createdAt" }, itemId: { $first: "$itemId" } } },
    { $sort: { at: -1 } },
  ]);
  const items = await Item.find({ _id: { $in: rows.map((row) => row.itemId) } }).select("productId vendorId").lean();
  const [products, vendors] = await Promise.all([
    Product.find({ _id: { $in: items.map((item) => item.productId) } }).select("name").lean(),
    Vendor.find({ _id: { $in: items.map((item) => item.vendorId) } }).select("name").lean(),
  ]);
  const itemOf = new Map(items.map((item) => [String(item._id), item]));
  const name = (list: { _id: Types.ObjectId; name: string }[], id: unknown) => list.find((doc) => String(doc._id) === String(id))?.name ?? "";
  return rows.map((row) => {
    const item = itemOf.get(String(row.itemId));
    return { ref: row._id, pieces: row.pieces, at: row.at.toISOString(), product: name(products, item?.productId), vendor: name(vendors, item?.vendorId) };
  });
}

async function unshelved(locationId: Types.ObjectId): Promise<{ total: number; products: UnshelvedProduct[] }> {
  const rows = await Item.aggregate<{ _id: Types.ObjectId; pieces: number; sku: string }>([
    { $match: { locationId, status: "available", binId: null } },
    { $group: { _id: "$productId", pieces: { $sum: 1 }, sku: { $first: "$sku" } } },
    { $sort: { pieces: -1, _id: 1 } },
  ]);
  const top = rows.slice(0, UNSHELVED_PRODUCTS);
  const products = await Product.find({ _id: { $in: top.map((row) => row._id) } }).select("name").lean();
  return {
    total: rows.reduce((total, row) => total + row.pieces, 0),
    products: top.map((row) => ({
      productId: String(row._id), sku: row.sku, pieces: row.pieces,
      name: products.find((product) => String(product._id) === String(row._id))?.name ?? row.sku,
    })),
  };
}

/** Sent from here and not yet scanned in at the other end. */
async function onTheWay(actor: Actor, locationId: Types.ObjectId) {
  const filter = { $and: [transferScope(actor), awaitingReceipt, { fromLocationId: locationId }] };
  const [total, docs] = await Promise.all([
    Transfer.countDocuments(filter),
    Transfer.find(filter).sort({ dispatchedAt: 1, _id: 1 }).limit(ROWS).lean(),
  ]);
  const rows = (await transferViews(docs)).map((view) => toRow(view, view.dispatchedAt ?? view.createdAt, view.dispatchedBy));
  return { total, rows };
}

/**
 * Read-only Godown 1 (receiving) Home. The send and incoming lists come from
 * the same transfer task list as before, so permissions and scope are unchanged.
 */
export async function getReceivingHome(actor: Actor, locationId?: string, now = new Date()): Promise<ReceivingHomeData> {
  if (locationId) assertLocation(actor, locationId);
  const location = await homeLocation(actor, locationId);
  const empty = { generatedAt: now.toISOString(), location, nextStop: null, available: null, receipts: [], unshelved: null, send: null, onTheWay: null, incoming: null };
  if (!location) return empty;
  const id = new Types.ObjectId(location.id);
  const canInventory = can(actor, "inventory.view");
  const canTransfers = can(actor, "transfers.view");
  const [available, receipts, bins, tasks, road, nextGodown] = await Promise.all([
    canInventory ? Item.countDocuments({ locationId: id, status: "available" }) : null,
    canInventory ? receiptsToday(id, now) : [],
    canInventory ? unshelved(id) : null,
    canTransfers ? listTransferTasks(actor, location.id, QUEUE_LIMIT) : null,
    canTransfers ? onTheWay(actor, id) : null,
    Location.findOne({ active: true, type: "godown", _id: { $ne: id } }).select("code name type").sort({ code: 1 }).lean(),
  ]);
  const rows = (status: TransferView["status"], side: "from" | "to") => (tasks?.rows ?? [])
    .filter((row) => row.transfer.status === status && row.transfer[side].id === location.id).map((row) => row.transfer);
  const send = rows("approved", "from").map((view) => toRow(view, view.approvedAt ?? view.createdAt, view.direct ? view.requestedBy : view.approvedBy))
    .sort((a, b) => Date.parse(a.since) - Date.parse(b.since));
  const incoming = rows("in_transit", "to").map((view) => toRow(view, view.dispatchedAt ?? view.createdAt, view.dispatchedBy));
  const next = road?.rows[0]?.to ?? send[0]?.to
    ?? (nextGodown ? { id: String(nextGodown._id), code: nextGodown.code, name: nextGodown.name, type: nextGodown.type } : null);
  return {
    ...empty,
    nextStop: next,
    available,
    receipts,
    unshelved: bins,
    send: tasks && can(actor, "transfers.dispatch") ? { total: send.length, rows: send.slice(0, ROWS) } : null,
    onTheWay: road,
    incoming: tasks && can(actor, "transfers.receive") ? { total: incoming.length, rows: incoming.slice(0, ROWS) } : null,
  };
}
