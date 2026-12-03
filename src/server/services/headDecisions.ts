import { discrepancyProgress, SHORTAGE_REASON_LABEL } from "@/lib/transferDiscrepancy";
import type { HeadDecision, HeadPlace, HeadQueue } from "@/lib/headHome";
import { isOwnerAdmin } from "@/lib/rbac/permissions";
import { Location } from "@/models/Location";
import { StockCount } from "@/models/StockCount";
import { Vendor } from "@/models/Vendor";
import { VendorBill } from "@/models/VendorBill";
import { can, type Actor } from "@/server/actor";
import { locationFilter, oid } from "@/server/scope";
import { listTransferTasks, type TransferTaskRow } from "./transferQueues";
import { describeTransferStock, type TransferView } from "./transfers";

/** Decisions per queue sent to Home; the card shows the first few and links to the full queue. */
const QUEUE_LIMIT = 50;
/** Godown availability is looked up only for the request rows Home actually shows. */
const CHECKED_REQUESTS = 3;

const place = (location: TransferView["from"]): HeadPlace => ({ id: location.id, code: location.code, name: location.name, type: location.type });
const queue = (rows: HeadDecision[]): HeadQueue => ({ total: rows.length, rows });

function base(transfer: TransferView, kind: HeadDecision["kind"], since: string): HeadDecision {
  return {
    id: transfer.id, ref: transfer.ref, kind, from: place(transfer.from), to: place(transfer.to), at: null, since,
    amount: 0, products: transfer.lines.length, available: null, detail: "", canAct: true,
  };
}

function request(transfer: TransferView): HeadDecision {
  return { ...base(transfer, "request", transfer.createdAt), amount: transfer.lines.reduce((total, line) => total + line.qty, 0),
    detail: transfer.requestedBy ? "Requested by " + transfer.requestedBy : "" };
}

function missing(transfer: TransferView): HeadDecision {
  const progress = discrepancyProgress(transfer);
  const report = transfer.shortageReport;
  const detail = report
    ? `${SHORTAGE_REASON_LABEL[report.reason]} · reported by ${report.by}`
    : progress.unexpected ? `${progress.unexpected} unexpected ${progress.unexpected === 1 ? "piece" : "pieces"} arrived` : "No reason reported yet";
  return { ...base(transfer, "missing", report?.at ?? transfer.receivedAt ?? transfer.createdAt), amount: progress.unresolved.length || progress.reported, detail };
}

function receipt({ transfer, receipt: web }: TransferTaskRow, canAct: boolean): HeadDecision {
  const awaiting = web?.awaiting ?? transfer.items.filter((item) => !item.received).length;
  const reason = transfer.reason?.label ?? "";
  return { ...base(transfer, "receive", transfer.dispatchedAt ?? transfer.createdAt), amount: awaiting, canAct,
    detail: web?.productNames.length ? web.productNames.join(", ") : reason };
}

/** Pieces the source can supply now, counting each requested line up to its quantity. */
async function withAvailability(rows: HeadDecision[], views: Map<string, TransferView>) {
  return Promise.all(rows.map(async (row, index) => {
    if (index >= CHECKED_REQUESTS) return row;
    const stock = await describeTransferStock(views.get(row.id)!);
    if (!stock.length || stock.some((line) => line.available === null)) return row;
    return { ...row, available: stock.reduce((total, line) => total + Math.min(line.qty, line.available ?? 0), 0) };
  }));
}

const oldestFirst = (a: HeadDecision, b: HeadDecision) => Date.parse(a.since) - Date.parse(b.since);

/**
 * The transfer decisions on Home come from the same task list as before, so
 * who sees what (approvals, discrepancies, E-Commerce receipts) is unchanged.
 */
export async function transferDecisions(actor: Actor, locationId?: string) {
  if (!can(actor, "transfers.view")) return { requests: null, missing: null, receiving: null, webReceivingUnassigned: false };
  const tasks = await listTransferTasks(actor, locationId, QUEUE_LIMIT);
  const views = new Map([...tasks.rows, ...tasks.monitoring].map((row) => [row.transfer.id, row.transfer]));
  const byStatus = (status: TransferView["status"]) => tasks.rows.filter((row) => row.transfer.status === status);
  // The transfer task list already orders requests newest first.
  const requests = byStatus("requested").map((row) => request(row.transfer));
  const missingRows = byStatus("received").map((row) => missing(row.transfer)).sort(oldestFirst);
  const receiving = [...byStatus("in_transit").map((row) => receipt(row, true)), ...tasks.monitoring.map((row) => receipt(row, false))].sort(oldestFirst);
  return {
    requests: can(actor, "transfers.approve") ? queue(await withAvailability(requests, views)) : null,
    missing: can(actor, "transfers.resolve") ? queue(missingRows) : null,
    // Receiving is staff work. The Owner holds every permission, so it stays off the Owner's decision list.
    receiving: receiving.length && !isOwnerAdmin(actor.role) ? queue(receiving) : null,
    webReceivingUnassigned: tasks.webReceivingUnassigned,
  };
}

export async function countDecisions(actor: Actor, locationId?: string): Promise<HeadQueue | null> {
  if (!can(actor, "counts.view") || !can(actor, "counts.approve")) return null;
  const scope = locationId ? { locationId: oid(locationId, "location") } : locationFilter(actor);
  const counts = await StockCount.find({ ...scope, status: "review" })
    .select("reference locationId locationName sku binCode missing found unexpected createdAt")
    .sort({ createdAt: 1, _id: 1 }).limit(QUEUE_LIMIT).lean();
  return queue(counts.map((count) => ({
    id: String(count._id), ref: count.reference, kind: "count", from: null, to: null,
    at: { id: String(count.locationId), code: "", name: count.locationName, type: null },
    since: count.createdAt.toISOString(),
    amount: (count.missing?.length ?? 0) + (count.found?.length ?? 0) + (count.unexpected?.length ?? 0),
    products: 0, available: null, canAct: true,
    detail: [count.sku ? "SKU " + count.sku : "", count.binCode ? "bin " + count.binCode : ""].filter(Boolean).join(" · "),
  })));
}

/** Owner only: deliveries billed without a cost price, waiting for an amount. */
export async function billDecisions(actor: Actor, locationId?: string): Promise<HeadQueue | null> {
  if (!can(actor, "payables.view") || !can(actor, "payables.edit")) return null;
  const scope = locationId ? { locationId: oid(locationId, "location") } : locationFilter(actor);
  const bills = await VendorBill.find({ ...scope, status: "draft" }).select("number vendorId locationId receiptRef quantity description createdAt")
    .sort({ createdAt: 1, _id: 1 }).limit(QUEUE_LIMIT).lean();
  const [vendors, locations] = await Promise.all([
    Vendor.find({ _id: { $in: bills.map((bill) => bill.vendorId) } }).select("name").lean(),
    Location.find({ _id: { $in: bills.map((bill) => bill.locationId) } }).select("code name type").lean(),
  ]);
  const nameOf = (list: { _id: unknown; name: string }[], id: unknown) => list.find((doc) => String(doc._id) === String(id))?.name ?? "";
  return queue(bills.map((bill) => {
    const at = locations.find((doc) => String(doc._id) === String(bill.locationId));
    return {
      id: String(bill._id), ref: bill.receiptRef || bill.number, kind: "bill", from: null, to: null,
      at: { id: String(bill.locationId), code: at?.code ?? "", name: nameOf(vendors, bill.vendorId) || "Vendor", type: null },
      since: (bill as { createdAt?: Date }).createdAt?.toISOString() ?? new Date().toISOString(),
      amount: bill.quantity, products: 1, available: null, canAct: true,
      detail: `${bill.description ? bill.description + " · " : ""}received at ${at?.name ?? "a godown"}`,
    } satisfies HeadDecision;
  }));
}
