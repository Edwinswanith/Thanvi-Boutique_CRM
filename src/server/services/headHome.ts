import { Types, type QueryFilter } from "mongoose";
import { addDays, istDay, startOfIstDay } from "@/lib/analytics/periods";
import { LATE_AFTER_DAYS, type HeadHomeData, type HeadLocation, type HeadPlace, type HeadSales, type HeadTransferAlert } from "@/lib/headHome";
import { Invoice } from "@/models/Invoice";
import { Location } from "@/models/Location";
import { Order } from "@/models/Order";
import { Transfer, type TransferDoc } from "@/models/Transfer";
import { can, type Actor } from "@/server/actor";
import { assertLocation, locationFilter, oid } from "@/server/scope";
import { DEMO_INVOICE_PREFIX } from "./analytics";
import { billDecisions, countDecisions, transferDecisions } from "./headDecisions";
import { stockSummary } from "./stock";
import { transferScope } from "./transfers";

const SOLD = ["closed", "paid"];
const ALERT_LIMIT = 100;
const TYPE_ORDER = { godown: 0, store: 1, online: 2 } as const;
type Places = Map<string, HeadPlace>;

async function places(): Promise<Places> {
  const docs = await Location.find({}).select("code name type").lean();
  return new Map(docs.map((doc) => [String(doc._id), { id: String(doc._id), code: doc.code, name: doc.name, type: doc.type }]));
}

const placeOf = (map: Places, id: unknown): HeadPlace => map.get(String(id)) ?? { id: String(id), code: "?", name: "?", type: null };

function involving(locationId?: string): QueryFilter<TransferDoc> {
  if (!locationId) return {};
  const id = oid(locationId, "location");
  return { $or: [{ fromLocationId: id }, { toLocationId: id }] };
}

/** In transit (with pieces still unscanned) and approved shop requests holding pieces but not sent. */
async function transferAlerts(actor: Actor, map: Places, locationId: string | undefined, now: Date) {
  if (!can(actor, "transfers.view")) return { onTheRoad: [], notSent: [] };
  const scoped = { $and: [transferScope(actor), involving(locationId)] };
  const lateSince = new Date(now.getTime() - LATE_AFTER_DAYS * 86_400_000);
  const [road, held] = await Promise.all([
    Transfer.find({ ...scoped, status: "in_transit", items: { $elemMatch: { received: { $ne: true } } } })
      .select("ref fromLocationId toLocationId items dispatchedAt createdAt").sort({ dispatchedAt: 1 }).limit(ALERT_LIMIT).lean(),
    Transfer.find({ ...scoped, status: "approved", reservedAt: { $ne: null }, approvedAt: { $lte: lateSince } })
      .select("ref fromLocationId toLocationId lines approvedAt createdAt").sort({ approvedAt: 1 }).limit(ALERT_LIMIT).lean(),
  ]);
  const alert = (doc: { _id: Types.ObjectId; ref: string; fromLocationId: unknown; toLocationId: unknown }, pieces: number, since: Date): HeadTransferAlert => ({
    id: String(doc._id), ref: doc.ref, from: placeOf(map, doc.fromLocationId), to: placeOf(map, doc.toLocationId), pieces, since: since.toISOString(),
  });
  return {
    onTheRoad: road.map((doc) => alert(doc, doc.items.filter((item) => !item.received).length, doc.dispatchedAt ?? doc.createdAt)),
    notSent: held.map((doc) => alert(doc, (doc.lines ?? []).reduce((total, line) => total + line.qty, 0), doc.approvedAt ?? doc.createdAt)),
  };
}

/** Today, yesterday, this week and last week, per location, from closed or paid invoices. Never cost or margin. */
async function sales(actor: Actor, map: Places, locationId: string | undefined, now: Date) {
  if (!can(actor, "dashboard.view")) return { sales: null, byLocationToday: new Map<string, number>() };
  const today = istDay(now);
  const at = (day: string) => startOfIstDay(new Date(Date.parse(day + "T12:00:00Z")));
  const [yesterday, weekStart, previousStart] = [at(addDays(today, -1)), at(addDays(today, -6)), at(addDays(today, -13))];
  const sinceToday = startOfIstDay(now);
  const sum = (from: Date, to?: Date) => ({ $sum: { $cond: [{ $and: [{ $gte: ["$createdAt", from] }, ...(to ? [{ $lt: ["$createdAt", to] }] : [])] }, "$totals.grandTotal", 0] } });
  const [rows, demo, sellers] = await Promise.all([
    Invoice.aggregate<{ _id: Types.ObjectId; today: number; yesterday: number; week: number; previousWeek: number }>([
      { $match: { ...locationFilter(actor), status: { $in: SOLD }, createdAt: { $gte: previousStart } } },
      { $group: { _id: "$locationId", today: sum(sinceToday), yesterday: sum(yesterday, sinceToday), week: sum(weekStart), previousWeek: sum(previousStart, weekStart) } },
    ]),
    Invoice.exists({ ...locationFilter(actor), number: { $regex: "^" + DEMO_INVOICE_PREFIX } }),
    // Every active shop and online counter in scope gets a bar, so a ₹0 week shows as an empty bar.
    Location.find({ ...locationFilter(actor, "_id"), active: true, type: { $in: ["store", "online"] } }).select("_id").lean(),
  ]);
  const week = new Map(rows.map((row) => [String(row._id), row.week]));
  const listed = [...new Set([...sellers.map((doc) => String(doc._id)), ...rows.filter((row) => row.week > 0).map((row) => String(row._id))])];
  const focused = locationId ? rows.filter((row) => String(row._id) === locationId) : rows;
  const total = (key: "today" | "yesterday" | "week" | "previousWeek") => focused.reduce((n, row) => n + row[key], 0);
  const result: HeadSales = {
    today: total("today"), yesterday: total("yesterday"), week: total("week"), previousWeek: total("previousWeek"),
    byLocation: listed.map((id) => {
      const location = placeOf(map, id);
      return { id: location.id, name: location.name, type: location.type, amount: week.get(id) ?? 0 };
    }).sort((a, b) => b.amount - a.amount || TYPE_ORDER[a.type ?? "online"] - TYPE_ORDER[b.type ?? "online"] || a.name.localeCompare(b.name)),
    includesSample: Boolean(demo),
  };
  return { sales: result, byLocationToday: new Map(rows.map((row) => [String(row._id), row.today])) };
}

/** Test-checkout website orders: the only order states the system records today. */
async function orders(actor: Actor, locationId?: string) {
  if (!can(actor, "orders.view")) return null;
  const scope = locationId ? { locationId: oid(locationId, "location") } : locationFilter(actor);
  const [row] = await Order.aggregate<{ confirmed: number; pending: number; paid: number }>([
    { $match: { ...scope, test: true, status: "confirmed" } },
    { $group: { _id: null, confirmed: { $sum: 1 },
      pending: { $sum: { $cond: [{ $eq: ["$paymentStatus", "pending"] }, 1, 0] } },
      paid: { $sum: { $cond: [{ $eq: ["$paymentStatus", "test_paid"] }, 1, 0] } } } },
  ]);
  return row?.confirmed ? { confirmed: row.confirmed, pending: row.pending, paid: row.paid } : null;
}

/**
 * Read-only Manager Head Home: every location as a tile, transfers that are
 * late or stuck, the decisions waiting (oldest first), sales and website orders.
 * Uses the same permission and location rules as the pages it links to.
 */
export async function getHeadHome(actor: Actor, locationId?: string, now = new Date()): Promise<HeadHomeData> {
  if (locationId) assertLocation(actor, locationId);
  const map = await places();
  const [stock, alerts, decisions, counts, money, online, bills] = await Promise.all([
    can(actor, "inventory.view") ? stockSummary(actor) : [],
    transferAlerts(actor, map, locationId, now),
    transferDecisions(actor, locationId),
    countDecisions(actor, locationId),
    sales(actor, map, locationId, now),
    orders(actor, locationId),
    billDecisions(actor, locationId),
  ]);
  const locations: HeadLocation[] = stock.map((row) => ({
    id: row.locationId, code: row.code, name: row.name, type: row.type as HeadLocation["type"],
    available: row.counts.available ?? 0, arriving: row.counts.in_transit ?? 0,
    salesToday: money.sales && row.type !== "godown" ? money.byLocationToday.get(row.locationId) ?? 0 : null,
  })).sort((a, b) => TYPE_ORDER[a.type ?? "online"] - TYPE_ORDER[b.type ?? "online"] || a.code.localeCompare(b.code));
  return {
    generatedAt: now.toISOString(),
    focus: locationId ? placeOf(map, locationId) : null,
    locations,
    ...alerts,
    ...decisions,
    counts,
    bills,
    sales: money.sales,
    orders: online,
  };
}
