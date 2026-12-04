import type { ClientSession } from "mongoose";
import { AppError } from "@/lib/api";
import { formatSeriesCode } from "@/lib/code39";
import { isBarcodeText } from "@/lib/barcodeScan";
import { isOwnerAdmin } from "@/lib/rbac/permissions";
import { formatPiece, formatSku, MAX_NUMBER_SEQUENCE, SKU_LENGTH_LIMIT, type NumberingPolicy } from "@/lib/skuNumbering";
import { numberSeriesUpdateSchema } from "@/lib/validation/schemas";
import { NumberSeries } from "@/models/NumberSeries";
import type { Actor } from "@/server/actor";
import { writeAudit } from "./audit";
import { inventoryPolicy, occupiedIdentifiers } from "./inventoryNumbering";

export interface SeriesView {
  key: string;
  label: string;
  prefix: string;
  next: number;
  padding: number;
  preview: string;
  inventoryNumbering?: NumberingPolicy;
}

function toView(doc: { key: string; label: string; prefix?: string | null; next: number; padding?: number | null; inventoryNumbering?: unknown }): SeriesView {
  const prefix = doc.prefix ?? "";
  const padding = doc.padding ?? 4;
  const policy = doc.key === "sku" ? inventoryPolicy(doc.inventoryNumbering) : undefined;
  return { key: doc.key, label: doc.label, prefix, next: doc.next, padding,
    preview: policy ? formatSku(prefix, doc.next, padding, policy.skuSeparator) : formatSeriesCode(prefix, doc.next, padding),
    ...(policy ? { inventoryNumbering: policy } : {}) };
}

/**
 * Issues the next code for a series atomically. Concurrent callers always get
 * distinct numbers because the increment happens inside a single findOneAndUpdate.
 */
export async function nextCode(key: string, session?: ClientSession): Promise<string> {
  const doc = await NumberSeries.findOneAndUpdate({ key }, { $inc: { next: 1 } }, { returnDocument: "before", session }).lean();
  if (!doc) throw new AppError(`Number series "${key}" is not configured`, 500);
  return formatSeriesCode(doc.prefix ?? "", doc.next, doc.padding ?? 4);
}

export async function listSeries(): Promise<SeriesView[]> {
  const docs = await NumberSeries.find().sort({ key: 1 }).lean();
  return docs.map(toView);
}

export async function updateSeries(actor: Actor, key: string, input: unknown): Promise<SeriesView> {
  const { expectedNext, inventoryNumbering, ...data } = numberSeriesUpdateSchema.parse(input);
  if (inventoryNumbering && (key !== "sku" || !isOwnerAdmin(actor.role))) {
    throw new AppError("Owner / Admin manages SKU and piece barcode policies", 403);
  }
  const before = await NumberSeries.findOne({ key }).lean();
  if (!before) throw new AppError("Number series not found", 404);
  if (key === "sku") {
    if (expectedNext !== undefined && expectedNext !== before.next) throw new AppError("The next SKU changed during receiving. Reload Numbering and try again.", 409);
    const policy = inventoryNumbering ?? inventoryPolicy(before.inventoryNumbering);
    const preview = formatSku(data.prefix, data.next, data.padding, policy.skuSeparator);
    if (!isBarcodeText(preview) || preview.length > SKU_LENGTH_LIMIT || !isBarcodeText(formatPiece(preview, MAX_NUMBER_SEQUENCE, policy.piece))) {
      throw new AppError("The SKU and piece format must fit within 30 and 40 Code 39 characters respectively", 422);
    }
    if (preview !== toView(before).preview && (await occupiedIdentifiers([preview])).size) {
      throw new AppError(`The next SKU ${preview} is already in use. Choose another number or format.`, 409);
    }
  }
  const filter = key === "sku" ? { key, next: before.next, updatedAt: before.updatedAt } : { key };
  const updated = await NumberSeries.findOneAndUpdate(filter, { $set: { ...data, ...(inventoryNumbering ? { inventoryNumbering } : {}) } }, { returnDocument: "after" }).lean();
  if (!updated) throw new AppError("Numbering changed. Reload and try again.", 409);
  await writeAudit(actor, {
    action: "numberSeries.update",
    entity: "numberSeries",
    entityId: key,
    before: toView(before),
    after: toView(updated),
  });
  return toView(updated);
}

export interface SeriesSeed {
  key: string;
  label: string;
  prefix: string;
  next: number;
  padding: number;
}

/** Creates the series if missing; never overwrites admin changes. */
export async function ensureSeries(seed: SeriesSeed): Promise<void> {
  await NumberSeries.updateOne({ key: seed.key }, { $setOnInsert: seed }, { upsert: true });
}
