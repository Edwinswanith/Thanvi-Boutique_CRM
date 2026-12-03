import type { QueryFilter } from "mongoose";
import { UNHELD_REQUEST, type GodownHomeData, type GodownLane, type GodownTask } from "@/lib/godownHome";
import { canFulfilOnlineOrders, ONLINE_STOCK_CODE } from "@/lib/onlineOrders";
import { Location } from "@/models/Location";
import { Transfer, type TransferDoc } from "@/models/Transfer";
import { can, type Actor } from "@/server/actor";
import { assertLocation, locationFilter, oid } from "@/server/scope";
import { myLocations } from "./myLocations";
import { getOnlineOrderQueue } from "./orderFulfilment";
import { dashboardStock } from "./stock";
import { awaitingReceipt } from "./transferQueues";
import { transferScope, transferViews, type TransferView } from "./transfers";

/** Rows shown per lane on Home; the lane total links to the full queue. */
export const GODOWN_HOME_ROWS = 3;
/** Approved transfers waiting at one godown are few; this only bounds a runaway query. */
const OUTGOING_LIMIT = 200;
const oldestFirst = { createdAt: 1, _id: 1 } as const;

function place(location: TransferView["from"]) {
  return { id: location.id, code: location.code, name: location.name, type: location.type };
}

function toTask(transfer: TransferView): GodownTask {
  const requested = transfer.lines.reduce((total, line) => total + line.qty, 0);
  const incoming = transfer.status === "in_transit";
  const held = !transfer.direct && Boolean(transfer.reservedAt);
  return {
    id: transfer.id,
    ref: transfer.ref,
    from: place(transfer.from),
    to: place(transfer.to),
    pieces: incoming ? transfer.items.length : transfer.direct && !transfer.planned ? null : requested,
    received: incoming ? transfer.items.filter((item) => item.received).length : 0,
    products: transfer.lines.length,
    held,
    planned: transfer.direct && transfer.planned,
    issue: incoming ? null : transfer.direct ? transfer.planIssue : held ? null : UNHELD_REQUEST,
    reason: transfer.reason?.label ?? null,
    by: incoming ? transfer.dispatchedBy : transfer.direct ? transfer.requestedBy : transfer.approvedBy,
    at: incoming ? transfer.dispatchedAt : transfer.approvedAt ?? transfer.createdAt,
  };
}

function lane(rows: TransferView[]): GodownLane {
  return { total: rows.length, rows: rows.slice(0, GODOWN_HOME_ROWS).map(toTask) };
}

async function arriving(actor: Actor, scoped: QueryFilter<TransferDoc>[], at: QueryFilter<TransferDoc>): Promise<GodownLane> {
  const filter = { $and: [...scoped, awaitingReceipt, locationFilter(actor, "toLocationId"), at] };
  const [total, docs] = await Promise.all([
    Transfer.countDocuments(filter),
    Transfer.find(filter).sort({ dispatchedAt: 1, _id: 1 }).limit(GODOWN_HOME_ROWS).lean(),
  ]);
  return { total, rows: (await transferViews(docs)).map(toTask) };
}

async function outgoing(actor: Actor, scoped: QueryFilter<TransferDoc>[], at: QueryFilter<TransferDoc>) {
  const docs = await Transfer.find({ $and: [...scoped, { status: "approved" }, locationFilter(actor, "fromLocationId"), at] })
    .sort(oldestFirst).limit(OUTGOING_LIMIT).lean();
  return transferViews(docs);
}

async function homeLocation(actor: Actor, locationId?: string) {
  const godowns = (await myLocations(actor)).filter((location) => location.type === "godown");
  const location = locationId ? godowns.find((option) => option.id === locationId) : godowns.length === 1 ? godowns[0] : undefined;
  return location ? { id: location.id, name: location.name, code: location.code } : null;
}

/**
 * Read-only view of a distribution godown's work, split by workflow: stock
 * arriving, approved shop requests and direct transfers. Same permissions and
 * location scope as the transfer task list; nothing here changes any record.
 */
export async function getGodownHome(actor: Actor, locationId?: string): Promise<GodownHomeData> {
  if (locationId) assertLocation(actor, locationId);
  const at = locationId ? oid(locationId, "location") : null;
  const scoped = [transferScope(actor)];
  const canView = can(actor, "transfers.view");
  const selected = homeLocation(actor, locationId);
  const [location, stock, incoming, leaving, places, onlineOrders] = await Promise.all([
    selected,
    can(actor, "inventory.view") ? dashboardStock(actor, locationId) : null,
    canView && can(actor, "transfers.receive") ? arriving(actor, scoped, at ? { toLocationId: at } : {}) : null,
    canView && can(actor, "transfers.dispatch") ? outgoing(actor, scoped, at ? { fromLocationId: at } : {}) : null,
    Location.find({ active: true }).select("code name type").sort({ type: -1, code: 1 }).lean(),
    selected.then((place) => place?.code === ONLINE_STOCK_CODE && canFulfilOnlineOrders(actor)
      ? getOnlineOrderQueue(actor, { limit: GODOWN_HOME_ROWS }) : undefined),
  ]);
  const sending = new Map<string, number>();
  for (const transfer of leaving ?? []) sending.set(transfer.to.id, (sending.get(transfer.to.id) ?? 0) + 1);
  return {
    location,
    available: stock?.available ?? null,
    incoming: stock?.incoming ?? null,
    arriving: incoming,
    requests: leaving ? lane(leaving.filter((transfer) => !transfer.direct)) : null,
    direct: leaving ? lane(leaving.filter((transfer) => transfer.direct)) : null,
    ...(onlineOrders ? { onlineOrders } : {}),
    // Shops and the website always; another godown only while stock is going there.
    destinations: places
      .map((doc) => ({ id: String(doc._id), code: doc.code, name: doc.name, type: doc.type, sending: sending.get(String(doc._id)) ?? 0 }))
      .filter((place) => place.type !== "godown" || place.sending > 0),
  };
}
