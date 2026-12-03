import type { PipelineStage, QueryFilter } from "mongoose";
import { hasPermission, isOwnerAdmin } from "@/lib/rbac/permissions";
import { discrepancyProgress } from "@/lib/transferDiscrepancy";
import { Location } from "@/models/Location";
import { Role } from "@/models/Role";
import { Transfer, type TransferDoc } from "@/models/Transfer";
import { User } from "@/models/User";
import { can, canAccessLocation, type Actor } from "@/server/actor";
import { locationFilter, oid } from "@/server/scope";
import {
  canReceiveTransferAt, describeIncomingProducts, isWebReceiptLocation, outstandingReceiptCodes,
  RECEIVING_PERMISSIONS, WEB_RECEIPT_LOCATION,
} from "./transferReceiving";
import { transferScope, transferViews, type TransferView } from "./transfers";

const taskTypes = [
  { status: "requested", permission: "transfers.approve", side: "fromLocationId", label: "Approve request" },
  { status: "approved", permission: "transfers.dispatch", side: "fromLocationId", label: "Dispatch" },
  { status: "in_transit", permission: "transfers.receive", side: "toLocationId", label: "Receive transfer" },
  { status: "received", permission: "transfers.resolve", side: null, label: "Review discrepancy" },
] as const;

const hasDifferences = { $or: [{ "shortCodes.0": { $exists: true } }, { "excessCodes.0": { $exists: true } }] };
/** A missing barcode without a stock resolution keeps the discrepancy open after its review. */
const unresolvedShortage = {
  $expr: { $gt: [{ $size: { $setDifference: ["$shortCodes", { $ifNull: ["$resolutions.code", []] }] } }, 0] },
};
const openDiscrepancy: QueryFilter<TransferDoc> = {
  status: "received", $and: [hasDifferences, { $or: [{ differencesReviewedAt: null }, unresolvedShortage] }],
};

function taskLabel(transfer: TransferView) {
  if (transfer.status !== "received") return taskTypes.find((task) => task.status === transfer.status)!.label;
  return discrepancyProgress(transfer).stage === "resolution_pending" ? "Resolve missing pieces" : "Review discrepancy";
}
export const awaitingReceipt: QueryFilter<TransferDoc> = { status: "in_transit", items: { $elemMatch: { received: { $ne: true } } } };

/** Count all open shipments and outstanding pieces while loading only the preview rows. */
export async function awaitingReceiptSummary(scope: QueryFilter<TransferDoc>, limit: number, order: "oldest" | "newest" = "oldest", offset = 0) {
  type ReceiptFacet = {
    rows: Parameters<typeof transferViews>[0];
    counts: { total: number; pieces: number }[];
  };
  const rowOrder: PipelineStage.FacetPipelineStage[] = order === "newest"
    ? [
      { $set: { sentAt: { $ifNull: ["$dispatchedAt", "$createdAt"] } } },
      { $sort: { sentAt: -1, _id: -1 } },
    ]
    : [{ $sort: { dispatchedAt: 1, _id: 1 } }];
  const [result] = await Transfer.aggregate<ReceiptFacet>([
    { $match: { $and: [scope, awaitingReceipt] } },
    { $facet: {
      rows: [...rowOrder, { $skip: offset }, { $limit: limit }],
      counts: [{ $group: {
        _id: null,
        total: { $sum: 1 },
        pieces: { $sum: { $size: { $filter: {
          input: "$items",
          as: "piece",
          cond: { $ne: [{ $ifNull: ["$$piece.received", false] }, true] },
        } } } },
      } }],
    } },
  ]);
  const { total, pieces } = result.counts[0] ?? { total: 0, pieces: 0 };
  return { total, pieces, rows: await transferViews(result.rows) };
}

const recentFirst = { createdAt: -1, _id: -1 } as const;

export interface TransferTaskRow {
  transfer: TransferView;
  label: string;
  receipt?: { productNames: string[]; awaiting: number };
}

export interface TransferTasks {
  total: number;
  approvals: number;
  rows: TransferTaskRow[];
  monitoring: TransferTaskRow[];
  webReceivingUnassigned: boolean;
}

export const TRANSFERS_PER_PAGE = 25;
export const transferQueues = ["tasks", "open", "incoming", "differences", "history"] as const;
export type TransferQueue = (typeof transferQueues)[number];

function matchesLocation(locationId: string) {
  const id = oid(locationId, "location");
  return { $or: [{ fromLocationId: id }, { toLocationId: id }] };
}

function scope(actor: Actor, locationId?: string): QueryFilter<TransferDoc>[] {
  return [transferScope(actor), ...(locationId ? [matchesLocation(locationId)] : [])];
}

export async function describeWebReceipt(transfer: TransferView): Promise<TransferTaskRow["receipt"]> {
  if (transfer.status !== "in_transit" || !isWebReceiptLocation(transfer.to)) return undefined;
  const pending = new Set(outstandingReceiptCodes(transfer));
  const products = await describeIncomingProducts(transfer);
  return {
    productNames: products.filter((product) => product.codes.some((code) => pending.has(code))).map((product) => product.name),
    awaiting: pending.size,
  };
}

export async function hasWebReceiver(locationId: string) {
  const roles = await Role.find({ isSystem: { $ne: true } }).select("slug builtIn permissions isSystem confidential allLocations").lean();
  const eligible = roles.filter((role) =>
    hasPermission(role, "transfers.view") && RECEIVING_PERMISSIONS.some((grant) => hasPermission(role, grant)));
  if (!eligible.length) return false;
  return Boolean(await User.exists({
    active: true,
    $or: [
      // Owner access can cover a receipt while an employee is assigned to WEB.
      { roleId: { $in: eligible.filter((role) => role.allLocations && !isOwnerAdmin(role)).map((role) => role._id) } },
      { roleId: { $in: eligible.map((role) => role._id) }, locationIds: locationId },
    ],
  }));
}

async function actionTasks(scoped: QueryFilter<TransferDoc>[], conditions: QueryFilter<TransferDoc>[], limit: number, offset: number) {
  if (!conditions.length) return { total: 0, approvals: 0, rows: [] };
  type TaskFacet = {
    rows: Parameters<typeof transferViews>[0];
    counts: { total: number; approvals: number }[];
  };
  const [result] = await Transfer.aggregate<TaskFacet>([
    { $match: { $and: [...scoped, { $or: conditions }] } },
    {
      $facet: {
        rows: [
          { $addFields: { priority: { $indexOfArray: [taskTypes.map((task) => task.status), "$status"] } } },
          { $sort: { priority: 1, ...recentFirst } },
          { $skip: offset },
          { $limit: limit },
        ],
        counts: [{ $group: { _id: null, total: { $sum: 1 }, approvals: { $sum: { $cond: [{ $eq: ["$status", "requested"] }, 1, 0] } } } }],
      },
    },
  ]);
  const views = await transferViews(result.rows);
  const rows = await Promise.all(views.map(async (transfer) => ({
    transfer, label: taskLabel(transfer), receipt: await describeWebReceipt(transfer),
  })));
  return {
    total: result.counts[0]?.total ?? 0,
    approvals: result.counts[0]?.approvals ?? 0,
    rows,
  };
}

export async function listTransferTasks(actor: Actor, locationId?: string, limit = 5, offset = 0): Promise<TransferTasks> {
  const scoped = scope(actor, locationId);
  const location = await Location.findOne({
    ...WEB_RECEIPT_LOCATION,
    ...(locationId ? { _id: oid(locationId, "location") } : locationFilter(actor, "_id")),
  }).select("code type").lean();
  const web = location && canAccessLocation(actor, String(location._id)) ? location : null;
  const canReceiveWeb = web && canReceiveTransferAt(actor, { ...web, id: String(web._id) });
  const conditions: QueryFilter<TransferDoc>[] = [];
  for (const task of taskTypes) {
    if (task.status === "in_transit") {
      if (can(actor, task.permission)) conditions.push({ ...awaitingReceipt, ...locationFilter(actor, task.side) });
      else if (canReceiveWeb && web) conditions.push({ ...awaitingReceipt, toLocationId: web._id });
    } else if (task.status === "received") {
      if (can(actor, task.permission)) conditions.push(openDiscrepancy);
    } else if (can(actor, task.permission)) {
      conditions.push({ status: task.status, ...locationFilter(actor, task.side) });
    }
  }
  const pendingWeb = web && can(actor, "transfers.view") ? { ...awaitingReceipt, toLocationId: web._id } : null;
  const showException = can(actor, "system.roles.edit");
  const [actions, monitorDocs, hasPendingWeb] = await Promise.all([
    actionTasks(scoped, conditions, limit, offset),
    pendingWeb && !canReceiveWeb ? Transfer.find(pendingWeb).sort(recentFirst).limit(5).lean() : [],
    pendingWeb && showException ? Transfer.exists(pendingWeb) : null,
  ]);
  const [monitoring, webReceivingUnassigned] = await Promise.all([
    transferViews(monitorDocs).then((views) => Promise.all(views.map(async (transfer) => ({
      transfer, label: "View incoming transfer", receipt: await describeWebReceipt(transfer),
    })))),
    web && hasPendingWeb ? hasWebReceiver(String(web._id)).then((assigned) => !assigned) : false,
  ]);
  return { ...actions, monitoring, webReceivingUnassigned };
}

export async function listTransferQueue(actor: Actor, queue: Exclude<TransferQueue, "tasks">, locationId: string | undefined, offset: number) {
  const filters: Record<Exclude<TransferQueue, "tasks">, QueryFilter<TransferDoc>> = {
    open: { status: { $in: ["requested", "approved", "in_transit"] } },
    incoming: { ...awaitingReceipt, $and: [locationFilter(actor, "toLocationId"), ...(locationId ? [{ toLocationId: oid(locationId, "location") }] : [])] },
    differences: hasDifferences,
    history: { status: { $in: ["received", "cancelled"] } },
  };
  const filter = { $and: [...scope(actor, locationId), filters[queue]] };
  const [total, docs] = await Promise.all([
    Transfer.countDocuments(filter),
    Transfer.find(filter).sort(recentFirst).skip(offset).limit(TRANSFERS_PER_PAGE).lean(),
  ]);
  return { total, rows: await transferViews(docs) };
}
