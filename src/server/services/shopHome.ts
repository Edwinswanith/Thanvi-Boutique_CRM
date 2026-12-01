import { Types } from "mongoose";
import { addDays, istDay, startOfIstDay } from "@/lib/analytics/periods";
import type { ShopBill, ShopCounter, ShopHomeData, ShopPlace, ShopTransfer } from "@/lib/shopHome";
import { Invoice } from "@/models/Invoice";
import { Item } from "@/models/Item";
import { Transfer } from "@/models/Transfer";
import { can, type Actor } from "@/server/actor";
import { assertLocation } from "@/server/scope";
import { DEMO_INVOICE_PREFIX } from "./analytics";
import { countDecisions } from "./headDecisions";
import { invoiceScope } from "./invoiceLifecycle";
import { myLocations } from "./myLocations";
import { awaitingReceipt } from "./transferQueues";
import { transferScope, transferViews, type TransferView } from "./transfers";

const ROWS = 3;
const LIMIT = 50;
const SOLD = ["closed", "paid"];

const place = (location: TransferView["from"]): ShopPlace => ({ id: location.id, code: location.code, name: location.name, type: location.type });

function toRow(view: TransferView): ShopTransfer {
  const status = view.status as ShopTransfer["status"];
  const sent = status === "in_transit";
  const since = { requested: view.createdAt, approved: view.approvedAt ?? view.createdAt, in_transit: view.dispatchedAt ?? view.createdAt }[status];
  const by = { requested: view.requestedBy, approved: view.approvedBy, in_transit: view.dispatchedBy }[status];
  return {
    id: view.id, ref: view.ref, from: place(view.from), status, since, by,
    pieces: sent ? view.items.length : view.lines.reduce((total, line) => total + line.qty, 0),
    products: view.lines.length,
    received: view.items.filter((item) => item.received).length,
  };
}

/** The store this Home is about: the focused one, or the actor's only store. */
export async function shopLocation(actor: Actor, locationId?: string): Promise<ShopPlace | null> {
  const stores = await myLocations(actor, ["store"]);
  const store = locationId ? stores.find((option) => option.id === locationId) : stores.length === 1 ? stores[0] : undefined;
  return store ? { id: store.id, code: store.code, name: store.name, type: store.type } : null;
}

async function transfersTo(actor: Actor, shop: Types.ObjectId) {
  const scope = transferScope(actor);
  const [incomingDocs, requestDocs, requestTotal] = await Promise.all([
    can(actor, "transfers.receive")
      ? Transfer.find({ $and: [scope, awaitingReceipt, { toLocationId: shop }] }).sort({ dispatchedAt: 1, _id: 1 }).limit(LIMIT).lean()
      : null,
    Transfer.find({ $and: [scope, { toLocationId: shop, direct: { $ne: true }, status: { $in: ["requested", "approved", "in_transit"] } }] })
      .sort({ createdAt: -1, _id: -1 }).limit(ROWS).lean(),
    Transfer.countDocuments({ $and: [scope, { toLocationId: shop, direct: { $ne: true }, status: { $in: ["requested", "approved", "in_transit"] } }] }),
  ]);
  const [incoming, requests] = await Promise.all([incomingDocs ? transferViews(incomingDocs) : null, transferViews(requestDocs)]);
  return { incoming: incoming?.map(toRow) ?? null, requests: requests.map(toRow), requestTotal };
}

/** The godown stock last came from, for the picture when nothing is moving. */
async function lastSource(shop: Types.ObjectId): Promise<ShopPlace | null> {
  const doc = await Transfer.findOne({ toLocationId: shop }).sort({ createdAt: -1, _id: -1 }).lean();
  if (!doc) return null;
  const [view] = await transferViews([doc]);
  return view && view.from.type === "godown" ? place(view.from) : null;
}

async function counter(actor: Actor, shop: Types.ObjectId, now: Date): Promise<ShopCounter> {
  const scope = { ...invoiceScope(actor), locationId: shop };
  const today = startOfIstDay(now);
  const yesterday = startOfIstDay(new Date(Date.parse(addDays(istDay(now), -1) + "T12:00:00Z")));
  const [sold, bills, staff, waitingTotal, waiting, demo] = await Promise.all([
    Invoice.aggregate<{ _id: null; today: number; yesterday: number }>([
      { $match: { ...scope, status: { $in: SOLD }, createdAt: { $gte: yesterday } } },
      { $group: { _id: null,
        today: { $sum: { $cond: [{ $gte: ["$createdAt", today] }, "$totals.grandTotal", 0] } },
        yesterday: { $sum: { $cond: [{ $lt: ["$createdAt", today] }, "$totals.grandTotal", 0] } } } },
    ]),
    Invoice.countDocuments({ ...scope, status: { $ne: "cancelled" }, createdAt: { $gte: today } }),
    Invoice.aggregate<{ _id: string; bills: number; amount: number }>([
      { $match: { ...scope, status: { $in: SOLD }, createdAt: { $gte: today } } },
      { $group: { _id: { $ifNull: ["$salespersonName", ""] }, bills: { $sum: 1 }, amount: { $sum: "$totals.grandTotal" } } },
      { $sort: { amount: -1, _id: 1 } },
    ]),
    Invoice.countDocuments({ ...scope, status: "open" }),
    Invoice.find({ ...scope, status: "open" }).select("number customer.name customer.phone totals.grandTotal createdAt")
      .sort({ createdAt: 1, _id: 1 }).limit(ROWS).lean<{ _id: Types.ObjectId; number: string; customer?: { name?: string; phone?: string }; totals: { grandTotal: number }; createdAt: Date }[]>(),
    Invoice.exists({ ...scope, number: { $regex: "^" + DEMO_INVOICE_PREFIX } }),
  ]);
  return {
    today: sold[0]?.today ?? 0,
    yesterday: sold[0]?.yesterday ?? 0,
    bills,
    staff: staff.map((row) => ({ name: row._id || "Not recorded", bills: row.bills, amount: row.amount })),
    waiting: {
      total: waitingTotal,
      rows: waiting.map((doc): ShopBill => ({
        id: String(doc._id), number: doc.number, amount: doc.totals.grandTotal, at: doc.createdAt.toISOString(),
        customer: doc.customer?.name?.trim() || doc.customer?.phone?.trim() || "Walk-in",
      })),
    },
    includesSample: Boolean(demo),
  };
}

/**
 * Read-only Shop Manager Home for one store: stock sent here, this shop's
 * requests, today's counter (sales only, no cost or margin) and counts to
 * approve. Every list uses the same scope and permissions as its full page.
 */
export async function getShopHome(actor: Actor, locationId?: string, now = new Date()): Promise<ShopHomeData> {
  if (locationId) assertLocation(actor, locationId);
  const location = await shopLocation(actor, locationId);
  const empty: ShopHomeData = {
    generatedAt: now.toISOString(), location, source: null, available: null, arriving: 0,
    incoming: null, requests: null, counter: null, counts: null,
  };
  if (!location) return empty;
  const shop = new Types.ObjectId(location.id);
  const canTransfers = can(actor, "transfers.view");
  const [available, transfers, sales, counts] = await Promise.all([
    can(actor, "inventory.view") ? Item.countDocuments({ locationId: shop, status: "available" }) : null,
    canTransfers ? transfersTo(actor, shop) : null,
    can(actor, "sales.view") ? counter(actor, shop, now) : null,
    countDecisions(actor, location.id),
  ]);
  const incoming = transfers?.incoming ?? null;
  const source = incoming?.[0]?.from ?? transfers?.requests[0]?.from ?? (canTransfers ? await lastSource(shop) : null);
  return {
    ...empty,
    source,
    available,
    arriving: (incoming ?? []).reduce((total, row) => total + Math.max(0, row.pieces - row.received), 0),
    incoming: incoming ? { total: incoming.length, rows: incoming.slice(0, ROWS) } : null,
    requests: transfers ? { total: transfers.requestTotal, rows: transfers.requests } : null,
    counter: sales,
    counts: counts ? {
      total: counts.total,
      rows: counts.rows.slice(0, ROWS).map((row) => ({ id: row.id, ref: row.ref, differences: row.amount, detail: row.detail, since: row.since })),
    } : null,
  };
}
