import mongoose, { Types, type ClientSession } from "mongoose";
import { z } from "zod";
import { AppError } from "@/lib/api";
import type { TransferPermission } from "@/lib/rbac/permissions";
import {
  DISCREPANCY_OUTCOMES, SHORTAGE_NOTE_MAX, SHORTAGE_OTHER_NOTE_MIN, SHORTAGE_REASONS,
  type DiscrepancyOutcome, type DiscrepancyResolution, type ShortageReport,
} from "@/lib/transferDiscrepancy";
import { describeTransferReason, isTransferReason, reasonsFor, type TransferReason } from "@/lib/transferReasons";
import { codesSchema, MAX_TRANSFER_PIECES, objectId, transferRequestSchema, updateTransferPlanSchema } from "@/lib/validation/inventory";
import { Item } from "@/models/Item";
import { Location, type LocationType } from "@/models/Location";
import { Product } from "@/models/Product";
import { Transfer, type TransferStatus } from "@/models/Transfer";
import { can, canAccessLocation, type Actor } from "@/server/actor";
import { assertLocation, locationFilter, oid } from "@/server/scope";
import { writeAudit } from "./audit";
import { assertBinAt } from "./bins";
import { nextCode } from "./numberSeries";
import { escapeRegex } from "./stock";
import { transitionItem, transitionItems, type StockPiece } from "./stockLedger";
import { noDirectPlan, readDirectPlans, type DirectPlanState } from "./transferPlans";
import { availableCounts, productsForLines, transferProductFields, type TransferLine, type TransferProduct } from "./transferProducts";
import { canReceiveTransferAt, hasIncomingPhoto, pendingReceiptCodes, RECEIVING_PERMISSIONS } from "./transferReceiving";

export type { TransferProduct } from "./transferProducts";

export interface TransferView extends DirectPlanState {
  id: string;
  ref: string;
  status: TransferStatus;
  direct: boolean;
  from: { id: string; code: string; name: string; type: LocationType | null };
  to: { id: string; code: string; name: string; type: LocationType | null };
  lines: TransferLine[];
  items: { code: string; received: boolean }[];
  shortCodes: string[];
  excessCodes: string[];
  note: string;
  /** Structured direct-transfer reason; null on requests and transfers created before reasons existed. */
  reason: { key: TransferReason; detail: string; label: string } | null;
  requestedBy: string;
  approvedBy: string;
  dispatchedBy: string;
  receivedBy: string;
  createdAt: string;
  approvedAt: string | null;
  reservedAt: string | null;
  dispatchedAt: string | null;
  receivedAt: string | null;
  cancelledBy: string;
  cancelledAt: string | null;
  rejected: boolean;
  differenceReview: { by: string; at: string; note: string } | null;
  /** Latest saved investigation notes; saving them never changes stock. */
  investigation: { outcome: DiscrepancyOutcome; note: string; code: string; by: string; at: string } | null;
  /** Authorised stock corrections, one per missing barcode. */
  resolutions: DiscrepancyResolution[];
  /** The receiving employee's report when receiving closed with missing pieces. */
  shortageReport: ShortageReport | null;
}

export interface RequestedProduct {
  productId: string | null;
  sku: string;
  name: string;
  photoId: string | null;
  qty: number;
  available: number | null;
}

export interface ValidatedDispatchPiece {
  code: string;
  productId: string;
  sku: string;
  name: string;
}

type TransferLean = Awaited<ReturnType<typeof loadRaw>>;
const iso = (date: Date | null | undefined) => date ? new Date(date).toISOString() : null;

function requirePermission(actor: Actor, permission: TransferPermission | readonly TransferPermission[]) {
  const allowed = typeof permission === "string" ? can(actor, permission) : permission.some((grant) => can(actor, grant));
  if (!allowed) throw new AppError("You don't have permission to do this", 403);
}

async function loadRaw(id: string, session?: ClientSession, projection?: Record<string, unknown>) {
  const transfer = await Transfer.findById(oid(id, "transfer"), projection).session(session ?? null).lean();
  if (!transfer) throw new AppError("Transfer not found", 404);
  return transfer;
}

function isDirect(transfer: TransferLean) {
  if (transfer.reservedAt) return false;
  // Earlier direct transfers were approved at creation and may have informational lines.
  return transfer.direct ?? (transfer.status !== "requested" && (
    !transfer.lines?.length ||
    (transfer.approvedBy === transfer.requestedBy && !!transfer.approvedAt && transfer.approvedAt <= transfer.createdAt)
  ));
}

function requestLines(lines: TransferLean["lines"]): TransferLine[] {
  return (lines ?? []).map((line) => ({
    productId: line.productId ? String(line.productId) : null,
    sku: line.sku?.trim().toUpperCase() ?? "",
    description: line.description ?? "",
    qty: line.qty,
  }));
}

function planRecord(transfer: TransferLean) {
  return { id: String(transfer._id), planned: transfer.planned, planVersion: transfer.planVersion, lines: requestLines(transfer.lines) };
}

async function directPlan(transfer: TransferLean, session?: ClientSession) {
  if (!isDirect(transfer)) return noDirectPlan;
  const record = planRecord(transfer);
  return (await readDirectPlans([record], session)).get(record.id)!;
}

export async function transferViews(docs: TransferLean[]): Promise<TransferView[]> {
  const ids = docs.flatMap((doc) => [doc.fromLocationId, doc.toLocationId, ...(doc.resolutions ?? []).map((r) => r.locationId),
    ...(doc.shortageReport ? [doc.shortageReport.locationId] : [])]);
  if (!ids.length) return [];
  const [locations, plans] = await Promise.all([
    Location.find({ _id: { $in: ids } }, { code: 1, name: 1, type: 1 }).lean(),
    readDirectPlans(docs.filter(isDirect).map(planRecord)),
  ]);
  const locs = new Map(locations.map((location) => [String(location._id), location]));
  const loc = (id: unknown) => {
    const location = locs.get(String(id));
    return { id: String(id), code: location?.code ?? "?", name: location?.name ?? "?", type: location?.type ?? null };
  };
  return docs.map((doc) => ({
    id: String(doc._id),
    ref: doc.ref,
    status: doc.status,
    direct: isDirect(doc),
    ...(plans.get(String(doc._id)) ?? noDirectPlan),
    from: loc(doc.fromLocationId),
    to: loc(doc.toLocationId),
    lines: requestLines(doc.lines),
    items: doc.items.map((item) => ({ code: item.code, received: item.received })),
    shortCodes: doc.shortCodes,
    excessCodes: doc.excessCodes,
    note: doc.note ?? "",
    reason: isTransferReason(doc.reason) ? {
      key: doc.reason, detail: doc.reasonDetail ?? "", label: describeTransferReason(doc.reason, doc.reasonDetail ?? ""),
    } : null,
    requestedBy: doc.requestedBy ?? "",
    approvedBy: doc.approvedBy ?? "",
    dispatchedBy: doc.dispatchedBy ?? "",
    receivedBy: doc.receivedBy ?? "",
    createdAt: doc.createdAt.toISOString(),
    approvedAt: iso(doc.approvedAt),
    reservedAt: iso(doc.reservedAt),
    dispatchedAt: iso(doc.dispatchedAt),
    receivedAt: iso(doc.receivedAt),
    cancelledBy: doc.cancelledBy ?? "",
    cancelledAt: iso(doc.cancelledAt),
    rejected: doc.rejected ?? false,
    differenceReview: doc.differencesReviewedAt ? {
      by: doc.differencesReviewedBy ?? "", at: doc.differencesReviewedAt.toISOString(), note: doc.differencesReviewNote ?? "",
    } : null,
    investigation: doc.investigation ? {
      outcome: doc.investigation.outcome, note: doc.investigation.note, code: doc.investigation.code ?? "",
      by: doc.investigation.by, at: doc.investigation.at.toISOString(),
    } : null,
    resolutions: (doc.resolutions ?? []).map((r) => ({
      code: r.code, outcome: r.outcome, fromStatus: r.fromStatus, toStatus: r.toStatus, locationName: loc(r.locationId).name,
      note: r.note, by: r.by, at: r.at.toISOString(),
    })),
    shortageReport: doc.shortageReport ? {
      reason: doc.shortageReport.reason, note: doc.shortageReport.note ?? "", by: doc.shortageReport.by,
      locationName: loc(doc.shortageReport.locationId).name, at: doc.shortageReport.at.toISOString(),
      codes: [...doc.shortageReport.codes], dispatched: doc.shortageReport.dispatched,
      received: doc.shortageReport.received, missing: doc.shortageReport.missing,
    } : null,
  }));
}

function visible(actor: Actor, transfer: { fromLocationId: unknown; toLocationId: unknown }) {
  return canAccessLocation(actor, String(transfer.fromLocationId)) || canAccessLocation(actor, String(transfer.toLocationId));
}

export function transferScope(actor: Actor) {
  return actor.role.allLocations ? {} : {
    $or: [locationFilter(actor, "fromLocationId"), locationFilter(actor, "toLocationId")],
  };
}

export async function listTransfers(actor: Actor, status?: TransferStatus): Promise<TransferView[]> {
  const docs = await Transfer.find({ ...transferScope(actor), ...(status ? { status } : {}) }).sort({ createdAt: -1, _id: -1 }).limit(200).lean();
  return transferViews(docs);
}

export async function getTransfer(actor: Actor, id: string): Promise<TransferView> {
  const transfer = await loadRaw(id);
  if (!visible(actor, transfer)) throw new AppError("Transfer not found", 404);
  return (await transferViews([transfer]))[0];
}

export async function describeTransferStock(transfer: TransferView): Promise<RequestedProduct[]> {
  if ((transfer.direct && !transfer.planned) || transfer.planIssue || !transfer.lines.length) return [];
  const lines = await productsForLines(transfer.lines);
  const reservedFor = transfer.status === "approved" && transfer.reservedAt ? transfer.id : undefined;
  const available = await availableCounts(transfer.from.id, lines.flatMap(({ product }) => product ? [product] : []), { reservedFor });
  const byProduct = new Map<string, RequestedProduct>();
  for (const [index, { product, ...line }] of lines.entries()) {
    const productId = product ? String(product._id) : transfer.planned ? line.productId : null;
    const key = productId ?? "unresolved-" + index;
    const existing = byProduct.get(key);
    byProduct.set(key, {
      productId, sku: product?.sku ?? line.sku, name: product?.name ?? line.description,
      photoId: product?.photoIds?.[0] ?? null, qty: (existing?.qty ?? 0) + line.qty,
      available: product ? available.get(String(product._id)) ?? 0 : null,
    });
  }
  return [...byProduct.values()];
}

export async function hasTransferPhoto(transfer: TransferView, photoId: string) {
  if ((!transfer.direct || (transfer.planned && !transfer.planIssue)) && (await productsForLines(transfer.lines)).some(({ product }) => product?.photoIds?.includes(photoId))) return true;
  return hasIncomingPhoto(transfer, photoId);
}

async function transferLocations(fromId: string, toId: string, session?: ClientSession) {
  if (fromId === toId) throw new AppError("Source and destination must differ", 422);
  const locations = await Location.find({ _id: { $in: [fromId, toId] }, active: true }, { type: 1, name: 1 }).session(session ?? null).lean();
  const from = locations.find((location) => String(location._id) === fromId);
  const to = locations.find((location) => String(location._id) === toId);
  if (!from || !to) throw new AppError("Both locations must exist and be active", 422);
  return { from, to };
}

async function stockRequestLocations(actor: Actor, from: string, to: string) {
  requirePermission(actor, "transfers.create");
  assertLocation(actor, to);
  const locations = await transferLocations(from, to);
  if (locations.from.type !== "godown" || locations.to.type !== "store") throw new AppError("Choose a godown and your shop", 422);
  return locations;
}

const productSearch = z.object({
  from: objectId,
  to: objectId,
  q: z.string().trim().max(80).default(""),
  ids: z.string().max(2499).transform((value) => value.split(",")).pipe(z.array(objectId).max(100)).optional(),
});

export async function searchTransferProducts(actor: Actor, input: unknown): Promise<TransferProduct[]> {
  const { from, to, q, ids } = productSearch.parse(input);
  const locations = await stockRequestLocations(actor, from.toLowerCase(), to.toLowerCase());
  const term = escapeRegex(q);
  const search = ids ? { _id: { $in: ids } } : q ? { $or: [{ sku: { $regex: "^" + term, $options: "i" } }, { name: { $regex: term, $options: "i" } }] } : {
    _id: { $in: await Item.distinct("productId", { locationId: locations.from._id, status: "available" }) },
  };
  const products = await Product.find(search).select(transferProductFields).sort({ sku: 1 }).limit(ids?.length ?? 15).lean();
  const available = await availableCounts(from, products);
  return products.map((product) => ({
    id: String(product._id), sku: product.sku, name: product.name, category: product.category,
    photoId: product.photoIds?.[0] ?? null,
    available: available.get(String(product._id)) ?? 0,
  }));
}

export async function hasRequestProductPhoto(actor: Actor, sourceId: string, destinationId: string, productId: string, photoId: string) {
  await stockRequestLocations(actor, sourceId.toLowerCase(), destinationId.toLowerCase());
  return Boolean(await Product.exists({ _id: productId, photoIds: photoId }));
}

async function resolveTransferLines(lines: TransferLine[], session?: ClientSession, planned = false) {
  const label = planned ? "transfer plan" : "stock request";
  if (!lines.length) throw new AppError("Add at least one product to the " + label, 422);
  if (lines.some(({ qty }) => !Number.isSafeInteger(qty) || qty < 1)) throw new AppError("Enter a positive whole quantity for each product.", 422);
  if (lines.reduce((total, line) => total + line.qty, 0) > MAX_TRANSFER_PIECES) {
    throw new AppError(`A ${label} can contain up to 500 pieces. Split larger shipments into separate transfers.`, 422);
  }
  const resolved = await productsForLines(lines, session);
  return resolved.map(({ sku, product, qty }) => {
    if (!product) throw new AppError(sku ? `Product ${sku} was not found for this ${label}.` : `Select a product by SKU for each line of the ${label}.`, 422);
    return { productId: String(product._id), sku: product.sku, description: product.name, qty };
  });
}

type ResolvedLine = Awaited<ReturnType<typeof resolveTransferLines>>[number];

function requestedTotals(lines: ResolvedLine[]) {
  const totals = new Map<string, ResolvedLine>();
  for (const line of lines) {
    const prior = totals.get(line.productId);
    totals.set(line.productId, { ...line, qty: line.qty + (prior?.qty ?? 0) });
  }
  return [...totals.values()];
}

function assertRequestStock(line: ResolvedLine, available: number, source: string) {
  if (available < line.qty) {
    const pieces = available === 1 ? "piece" : "pieces";
    throw new AppError(`Only ${available} ${pieces} of ${line.sku} available at ${source}. ${line.qty} requested, ${line.qty - available} short.`, 409);
  }
}

async function checkRequestStock(sourceId: string, sourceName: string, lines: ResolvedLine[], session: ClientSession) {
  const totals = requestedTotals(lines);
  const counts = await availableCounts(sourceId, totals.map(({ productId, sku }) => ({ _id: oid(productId, "product"), sku })), { session });
  for (const line of totals) assertRequestStock(line, counts.get(line.productId) ?? 0, sourceName);
}

const stockPieceFields = "code locationId binId status";

async function reserveRequestStock(actor: Actor, transfer: TransferLean, sourceName: string, lines: ResolvedLine[], session: ClientSession) {
  const pieces: StockPiece[] = [];
  for (const line of requestedTotals(lines)) {
    const selected = await Item.find({ productId: line.productId, sku: line.sku, locationId: transfer.fromLocationId, status: "available" })
      .sort({ code: 1 }).limit(line.qty).select(stockPieceFields).session(session).lean<StockPiece[]>();
    assertRequestStock(line, selected.length, sourceName);
    pieces.push(...selected);
  }
  await transitionItems(actor, pieces, {
    expect: { status: "available", locationId: transfer.fromLocationId },
    set: { status: "reserved", transferId: transfer._id },
    movement: { type: "reserve", reference: transfer.ref },
  }, session);
}

async function validateDirectPlan(sourceId: string, lines: TransferLine[], session?: ClientSession) {
  const resolved = await resolveTransferLines(lines, session, true);
  const ids = new Set<string>();
  for (const { productId, sku } of resolved) {
    if (ids.has(productId)) throw new AppError(`${sku} appears twice. Enter the total quantity on one row.`, 422);
    ids.add(productId);
  }
  const available = await availableCounts(sourceId, resolved.map(({ productId, sku }) => ({ _id: oid(productId, "product"), sku })), { session });
  for (const { productId, sku, qty } of resolved) {
    const count = available.get(productId) ?? 0;
    if (qty > count) throw new AppError(`Only ${count} available piece(s) of ${sku} at the sending location. Update the planned quantity.`, 409);
  }
  return resolved;
}

export async function createTransfer(actor: Actor, input: unknown): Promise<TransferView> {
  const data = transferRequestSchema.parse(input);
  const sourceId = data.fromLocationId.toLowerCase();
  const destinationId = data.toLocationId.toLowerCase();
  requirePermission(actor, data.direct ? "transfers.direct" : "transfers.create");
  assertLocation(actor, data.direct ? sourceId : destinationId);
  const { from, to } = await transferLocations(sourceId, destinationId);
  if (!data.direct && (from.type !== "godown" || to.type !== "store")) throw new AppError("Request stock for a shop from a godown", 422);
  if (data.reason && !reasonsFor(from.type, to.type).includes(data.reason)) {
    throw new AppError("That transfer reason doesn't apply to a " + from.type + " → " + to.type + " transfer", 422);
  }
  const reason = data.reason ? { reason: data.reason, ...(data.reason === "other" ? { reasonDetail: data.reasonDetail } : {}) } : {};
  const planVersion = data.planned ? 1 : undefined;
  const method = data.direct ? { planned: data.planned, planVersion } : {};
  const session = await mongoose.startSession();
  let id: string;
  try {
    id = await session.withTransaction(async () => {
      const lines = data.planned ? await validateDirectPlan(sourceId, data.lines, session)
        : data.direct ? [] : await resolveTransferLines(data.lines, session);
      if (!data.direct) await checkRequestStock(sourceId, from.name, lines, session);
      const ref = await nextCode("transfer", session);
      const [doc] = await Transfer.create([{
        ref,
        fromLocationId: from._id,
        toLocationId: to._id,
        direct: data.direct,
        lines,
        ...method,
        note: data.note,
        ...reason,
        status: data.direct ? "approved" : "requested",
        requestedBy: actor.name,
        ...(data.direct ? { approvedBy: actor.name, approvedAt: new Date() } : {}),
      }], { session });
      if (data.direct && (doc.planned !== data.planned || doc.planVersion !== planVersion)) {
        throw new AppError("The transfer method could not be saved. Reload the page and try again.", 500);
      }
      await writeAudit(actor, {
        action: data.direct ? "transfer.create_direct" : "transfer.request", entity: "transfer", entityId: String(doc._id), reference: ref,
        ...(data.direct ? { after: { ...reason, ...method, ...(data.planned ? { lines } : {}) } } : {}),
      }, session);
      return String(doc._id);
    });
  } finally {
    await session.endSession();
  }
  return getTransfer(actor, id);
}

export async function updateDirectPlan(actor: Actor, id: string, input: unknown): Promise<TransferView> {
  requirePermission(actor, "transfers.direct");
  const data = updateTransferPlanSchema.parse(input);
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const transfer = await loadRaw(id, session);
      assertLocation(actor, String(transfer.fromLocationId));
      if (transfer.status !== "approved") {
        throw new AppError("Only a direct transfer awaiting dispatch can have its plan edited.", 409);
      }
      const plan = await directPlan(transfer, session);
      if (!plan.planned || !plan.planVersion) throw new AppError("This transfer has no editable product plan.", 409);
      const changed = "The transfer plan changed. Refresh the transfer and check the quantities before editing again.";
      if (plan.planVersion !== data.planVersion) throw new AppError(changed, 409);
      const lines = await validateDirectPlan(String(transfer.fromLocationId), data.lines, session);
      const planVersion = data.planVersion + 1;
      const updated = await Transfer.findOneAndUpdate(
        { _id: transfer._id, status: "approved", planVersion: transfer.planVersion ?? null },
        { $set: { planned: true, lines, planVersion } }, { returnDocument: "after", session },
      ).select("planned planVersion").lean();
      if (!updated || !updated.planned || updated.planVersion !== planVersion) throw new AppError(changed, 409);
      await writeAudit(actor, {
        action: "transfer.update_plan", entity: "transfer", entityId: id, reference: transfer.ref,
        before: { planVersion: data.planVersion, lines: requestLines(transfer.lines) },
        after: { planVersion, lines },
      }, session);
    });
  } finally {
    await session.endSession();
  }
  return getTransfer(actor, id);
}

async function setStatus(actor: Actor, transfer: TransferLean, from: TransferStatus[], patch: Record<string, unknown>, action: string, session?: ClientSession) {
  const result = await Transfer.updateOne({ _id: transfer._id, status: { $in: from } }, { $set: patch }, { session });
  if (!result.matchedCount) throw new AppError("The transfer status has changed. Refresh and try again.", 409);
  await writeAudit(actor, { action, entity: "transfer", entityId: String(transfer._id), reference: transfer.ref, after: patch }, session);
}

export async function approveTransfer(actor: Actor, id: string): Promise<TransferView> {
  requirePermission(actor, "transfers.approve");
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const transfer = await loadRaw(id, session);
      const sourceId = String(transfer.fromLocationId);
      assertLocation(actor, sourceId);
      if (transfer.status !== "requested") throw new AppError("Only pending requests can be approved", 409);
      const { from, to } = await transferLocations(sourceId, String(transfer.toLocationId), session);
      if (from.type !== "godown" || to.type !== "store") throw new AppError("Choose a godown and your shop", 422);
      const lines = await resolveTransferLines(requestLines(transfer.lines), session);
      await reserveRequestStock(actor, transfer, from.name, lines, session);
      const at = new Date();
      await setStatus(actor, transfer, ["requested"], { status: "approved", approvedBy: actor.name, approvedAt: at, reservedAt: at }, "transfer.approve", session);
    });
  } finally {
    await session.endSession();
  }
  return getTransfer(actor, id);
}

export async function rejectTransfer(actor: Actor, id: string): Promise<TransferView> {
  requirePermission(actor, "transfers.approve");
  const transfer = await loadRaw(id);
  assertLocation(actor, String(transfer.fromLocationId));
  await setStatus(actor, transfer, ["requested"], { status: "cancelled", rejected: true, cancelledBy: actor.name, cancelledAt: new Date() }, "transfer.reject");
  return getTransfer(actor, id);
}

export async function cancelTransfer(actor: Actor, id: string): Promise<TransferView> {
  requirePermission(actor, "transfers.cancel");
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const transfer = await loadRaw(id, session);
      if (!visible(actor, transfer)) throw new AppError("Transfer not found", 404);
      await setStatus(actor, transfer, ["requested", "approved"], { status: "cancelled", cancelledBy: actor.name, cancelledAt: new Date() }, "transfer.cancel", session);
      if (transfer.reservedAt) {
        const held = { status: "reserved" as const, transferId: transfer._id, locationId: transfer.fromLocationId };
        const pieces = await Item.find(held).select(stockPieceFields).session(session).lean<StockPiece[]>();
        await transitionItems(actor, pieces, {
          expect: held,
          set: { status: "available", transferId: null },
          movement: { type: "release", reference: transfer.ref },
        }, session);
      }
    });
  } finally {
    await session.endSession();
  }
  return getTransfer(actor, id);
}

function assertDispatchable(actor: Actor, transfer: TransferLean) {
  assertLocation(actor, String(transfer.fromLocationId));
  if (transfer.status !== "approved") throw new AppError("Only approved transfers can be dispatched", 409);
}

async function dispatchPlan(transfer: TransferLean, session?: ClientSession) {
  const plan = await directPlan(transfer, session);
  if (plan.planIssue) throw new AppError(plan.planIssue, 409);
  return plan.planned;
}

function dispatchStock(transfer: TransferLean) {
  return transfer.reservedAt ? { status: "reserved" as const, transferId: transfer._id } : { status: "available" as const };
}

export async function dispatchStockScope(actor: Actor, id: string) {
  requirePermission(actor, "transfers.dispatch");
  const transfer = await loadRaw(id);
  assertDispatchable(actor, transfer);
  const planned = await dispatchPlan(transfer);
  let products = null;
  if (planned) {
    const lines = await resolveTransferLines(requestLines(transfer.lines), undefined, true);
    products = lines.map(({ productId, sku }) => ({ productId: oid(productId, "product"), sku }));
  } else if (!isDirect(transfer)) {
    products = (await productsForLines(requestLines(transfer.lines)))
      .flatMap(({ product }) => product ? [{ productId: product._id, sku: product.sku }] : []);
  }
  return { locationId: transfer.fromLocationId, stock: dispatchStock(transfer), products };
}

async function validatePieces(transfer: TransferLean, planned: boolean, codes: string[], complete: boolean, session?: ClientSession) {
  const scanned = new Set<string>();
  for (const code of codes) {
    if (scanned.has(code)) throw new AppError(code + " is already on this transfer.", 422);
    scanned.add(code);
  }
  const items = await Item.find({ code: { $in: codes } }).select("code sku productId locationId status transferId").session(session ?? null).lean();
  const byCode = new Map(items.map((item) => [item.code, item]));
  const stock = dispatchStock(transfer);
  const requested = !isDirect(transfer) || planned ? await resolveTransferLines(requestLines(transfer.lines), session, planned) : [];
  const quantities = new Map<string, { sku: string; required: number; scanned: number }>();
  for (const line of requested) {
    const prior = quantities.get(line.productId);
    quantities.set(line.productId, { sku: line.sku, required: (prior?.required ?? 0) + line.qty, scanned: 0 });
  }
  for (const code of codes) {
    const item = byCode.get(code);
    if (!item) throw new AppError("No physical piece found for " + code + ". Scan the barcode on the item.", 404);
    const ownReservation = stock.transferId && item.status === "reserved" && item.transferId?.equals(stock.transferId);
    if (item.status !== "available" && !ownReservation) {
      throw new AppError(code + " is " + item.status.replace("_", " ") + (stock.transferId ? ". Scan a piece reserved for this request." : ". Scan an available piece."), 409);
    }
    if (!item.locationId.equals(transfer.fromLocationId)) throw new AppError(code + " is at another location. Scan a piece from the sending location.", 409);
    if (!quantities.size) continue;
    const quantity = quantities.get(String(item.productId));
    if (!quantity || quantity.sku !== item.sku) throw new AppError(`${code} belongs to ${item.sku}, which is not ${planned ? "on the transfer plan" : "requested on this transfer"}.`, 422);
    if (++quantity.scanned > quantity.required) throw new AppError(`The ${planned ? "plan" : "request"} allows only ${quantity.required} piece(s) of ${quantity.sku}.`, 422);
    if (stock.transferId && !ownReservation) throw new AppError(`${code} is not reserved for this request. Check its reserved barcodes.`, 409);
  }
  if (complete) {
    const missing = [...quantities.values()].find((quantity) => quantity.scanned < quantity.required);
    if (missing) throw new AppError(`Scan all ${missing.required} ${planned ? "planned" : "approved"} piece(s) of ${missing.sku} before marking sent.`, 422);
  }
  return byCode;
}

const pieceCode = z.string().trim().toUpperCase().min(1).max(40);
const scanInput = z.object({ code: pieceCode, codes: z.array(pieceCode).max(MAX_TRANSFER_PIECES - 1).default([]) });

export async function validateDispatchScan(actor: Actor, id: string, input: unknown): Promise<ValidatedDispatchPiece> {
  requirePermission(actor, "transfers.dispatch");
  const { code, codes } = scanInput.parse(input);
  const transfer = await loadRaw(id, undefined, {
    fromLocationId: 1, status: 1, direct: 1, planned: 1, planVersion: 1, lines: 1,
    approvedBy: 1, requestedBy: 1, approvedAt: 1, reservedAt: 1, createdAt: 1,
  });
  assertDispatchable(actor, transfer);
  const planned = await dispatchPlan(transfer);
  if (codes.includes(code)) throw new AppError(code + " is already on this transfer.", 422);
  const items = await validatePieces(transfer, planned, !isDirect(transfer) || planned ? [...codes, code] : [code], false);
  // A successful validation guarantees the submitted code is in this map.
  const item = items.get(code)!;
  const product = await Product.findById(item.productId).select("name").lean<{ name: string }>();
  return { code, productId: String(item.productId), sku: item.sku, name: product?.name ?? item.sku };
}

export async function dispatchTransfer(actor: Actor, id: string, input: unknown): Promise<TransferView> {
  requirePermission(actor, "transfers.dispatch");
  const { codes } = codesSchema.parse(input);
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const transfer = await loadRaw(id, session);
      assertDispatchable(actor, transfer);
      await validatePieces(transfer, await dispatchPlan(transfer, session), codes, true, session);
      const moved = [];
      for (const code of codes) {
        const item = await transitionItem(
          actor,
          {
            code,
            expect: { ...dispatchStock(transfer), locationId: transfer.fromLocationId },
            set: { status: "in_transit", locationId: transfer.toLocationId, binId: null, transferId: transfer._id },
            movement: { type: "dispatch", reference: transfer.ref },
          },
          session,
        );
        moved.push({ itemId: item._id, code, received: false });
      }
      const result = await Transfer.updateOne(
        { _id: transfer._id, status: "approved" },
        { $set: { status: "in_transit", items: moved, dispatchedBy: actor.name, dispatchedAt: new Date() } },
        { session },
      );
      if (!result.matchedCount) throw new AppError("Transfer changed while dispatching", 409);
      await writeAudit(actor, { action: "transfer.dispatch", entity: "transfer", entityId: id, reference: transfer.ref, after: { pieces: moved.length } }, session);
    });
  } finally {
    await session.endSession();
  }
  return getTransfer(actor, id);
}

async function assertReceivable(actor: Actor, transfer: TransferLean, session?: ClientSession) {
  const id = String(transfer.toLocationId);
  assertLocation(actor, id);
  const location = can(actor, "transfers.receive") ? null
    : await Location.findById(transfer.toLocationId).select("code type").session(session ?? null).lean();
  if (!canReceiveTransferAt(actor, { id, code: location?.code, type: location?.type })) {
    throw new AppError("You don't have permission to receive stock at this destination", 403);
  }
  if (transfer.status !== "in_transit") throw new AppError("Only in-transit transfers can be received", 409);
}

export async function validateReceiptScan(actor: Actor, id: string, input: unknown) {
  requirePermission(actor, RECEIVING_PERMISSIONS);
  const { code, codes } = scanInput.parse(input);
  const transfer = await loadRaw(id, undefined, { ref: 1, status: 1, toLocationId: 1, items: { $elemMatch: { code } } });
  await assertReceivable(actor, transfer);
  await pendingReceiptCodes({ ...transfer, items: transfer.items ?? [] }, [code]);
  if (codes.includes(code)) throw new AppError(`${code} is already verified for this receipt.`, 422);
  return { code };
}

const receiveInput = codesSchema.extend({
  codes: z.array(pieceCode).max(MAX_TRANSFER_PIECES).default([]),
  final: z.boolean().default(false),
  missingCodes: z.array(pieceCode).max(MAX_TRANSFER_PIECES).default([]),
  /** What the employee observed; required when reporting missing pieces. */
  reason: z.enum(SHORTAGE_REASONS).optional(),
  note: z.string().trim().max(SHORTAGE_NOTE_MAX, `Keep the notes under ${SHORTAGE_NOTE_MAX} characters`).default(""),
}).refine((value) => value.final || value.codes.length > 0, "Verify at least one piece")
  .refine((value) => !value.final || value.missingCodes.length > 0, "Confirm the missing barcodes before closing this transfer")
  .refine((value) => !value.final || value.reason, { message: "Choose a reason for reporting the missing pieces", path: ["reason"] })
  .refine((value) => value.reason !== "other" || value.note.length >= SHORTAGE_OTHER_NOTE_MIN,
    { message: "Explain what you observed when the reason is Other", path: ["note"] });

const sameCodes = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((code) => b.includes(code));

/** A receipt accepts only dispatched pieces. Reporting shortages requires confirming the exact outstanding codes. */
export async function receiveTransfer(actor: Actor, id: string, input: unknown): Promise<TransferView> {
  requirePermission(actor, RECEIVING_PERMISSIONS);
  const { codes, binId, final, missingCodes, reason, note } = receiveInput.parse(input);
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const transfer = await loadRaw(id, session);
      // A repeated submission of a shortage report that already closed receiving is a no-op, not a second report.
      if (final && transfer.status === "received" && transfer.shortageReport && sameCodes(transfer.shortCodes, missingCodes)) {
        assertLocation(actor, String(transfer.toLocationId));
        return;
      }
      await assertReceivable(actor, transfer, session);
      await assertBinAt(binId, String(transfer.toLocationId));
      // A retry of a committed partial receipt has no new stock to move.
      const pending = await pendingReceiptCodes(transfer, codes, { session, retry: true });
      if (!final && !pending.length) return;
      const arriving = new Set(pending);
      const items = transfer.items.map((item) => ({ ...item, received: item.received || arriving.has(item.code) }));
      const outstanding = items.filter((item) => !item.received).map((item) => item.code);
      const confirmedMissing = new Set(missingCodes);
      if (final && (outstanding.length !== missingCodes.length || outstanding.some((code) => !confirmedMissing.has(code)))) {
        throw new AppError("The missing pieces changed. Refresh the transfer and review the pending barcodes before confirming.", 409);
      }
      for (const code of pending) {
        await transitionItem(
          actor,
          {
            code,
            expect: { status: "in_transit", locationId: transfer.toLocationId, transferId: transfer._id },
            set: { status: "available", binId: binId ? new Types.ObjectId(binId) : null, transferId: null },
            movement: { type: "transfer_receive", reference: transfer.ref },
          },
          session,
        );
      }
      const done = final || !outstanding.length;
      const shortCodes = final ? outstanding : [];
      const at = new Date();
      // Codes and counts come from the stored transfer, not the request.
      const shortageReport = final ? {
        reason: reason!, note, by: actor.name, byId: Types.ObjectId.isValid(actor.id) ? new Types.ObjectId(actor.id) : null,
        locationId: transfer.toLocationId, at, codes: shortCodes,
        dispatched: items.length, received: items.length - outstanding.length, missing: shortCodes.length,
      } : null;
      const result = await Transfer.updateOne(
        { _id: transfer._id, status: "in_transit" },
        { $set: { items, shortCodes, receivedBy: actor.name, receivedAt: at, ...(done ? { status: "received" } : {}), ...(shortageReport ? { shortageReport } : {}) } },
        { session },
      );
      if (!result.matchedCount) throw new AppError("Transfer changed while receiving", 409);
      await writeAudit(actor, {
        action: done ? "transfer.receive" : "transfer.receive_partial", entity: "transfer", entityId: id, reference: transfer.ref,
        after: {
          received: items.length - outstanding.length, short: shortCodes.length, excess: transfer.excessCodes.length, missingCodes: shortCodes,
          ...(shortageReport ? { shortageReason: shortageReport.reason, shortageNote: note } : {}),
        },
      }, session);
    });
  } finally {
    await session.endSession();
  }
  return getTransfer(actor, id);
}

export async function reviewTransferDifferences(actor: Actor, id: string, input: unknown): Promise<TransferView> {
  requirePermission(actor, "transfers.resolve");
  const { note, outcome } = z.object({
    note: z.string().trim().min(1, "Enter a review note").max(500),
    // Optional so older clients keep working; the discrepancy workspace always sends it.
    outcome: z.enum(DISCREPANCY_OUTCOMES).optional(),
  }).parse(input);
  const transfer = await loadRaw(id);
  if (!visible(actor, transfer)) throw new AppError("Transfer not found", 404);
  if (transfer.status !== "received") throw new AppError("Finish receiving before reviewing discrepancies", 409);
  if (!transfer.shortCodes.length && !transfer.excessCodes.length) throw new AppError("There are no discrepancies to review", 409);
  const at = new Date();
  // Reviewing acknowledges the investigation. It never changes stock.
  const fields = {
    differencesReviewedBy: actor.name, differencesReviewedAt: at, differencesReviewNote: note,
    ...(outcome ? { investigation: { outcome, note, code: "", by: actor.name, at } } : {}),
  };
  const result = await Transfer.updateOne({ _id: transfer._id, status: "received", differencesReviewedAt: null }, { $set: fields });
  if (!result.matchedCount) throw new AppError("A discrepancy review has already been saved", 409);
  await writeAudit(actor, { action: "transfer.review_differences", entity: "transfer", entityId: id, reference: transfer.ref, after: fields });
  return getTransfer(actor, id);
}
