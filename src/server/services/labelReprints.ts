import { z } from "zod";
import { AppError } from "@/lib/api";
import { labelBatches } from "@/lib/receiptLabels";
import { isReprintable, MAX_REPRINT_LABELS, REPRINTABLE_STATUSES, reprintBlockReason } from "@/lib/pieceLabels";
import { Item } from "@/models/Item";
import { Location } from "@/models/Location";
import { Product } from "@/models/Product";
import { canAccessLocation, type Actor } from "@/server/actor";
import { locationFilter } from "@/server/scope";
import { writeAudit } from "./audit";
import { canPrintLabels } from "./productInventory";
import { getReceiptSummary } from "./receipts";

/**
 * Barcode label reprinting. Reprints use the pieces' original permanent codes;
 * nothing here creates codes, pieces or stock. Only pieces held at the actor's
 * locations in a reprintable status qualify.
 */

const code = z.string().trim().toUpperCase().min(1).max(40);
const ref = z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9-]{0,39}$/, "Invalid receipt reference");
const planInput = z.union([
  z.object({ codes: z.array(code).min(1).max(MAX_REPRINT_LABELS) }),
  z.object({ receiptRef: ref }),
]);
const reprintInput = z.object({
  codes: z.array(code).min(1, "Select at least one piece").max(MAX_REPRINT_LABELS, `Reprint up to ${MAX_REPRINT_LABELS} labels at a time`),
  source: z.enum(["piece", "selection", "receipt"]),
  receiptRef: ref.optional(),
});

export interface ReprintPlan {
  printable: string[];
  blocked: { code: string; reason: string }[];
  receiptRef: string | null;
}

function assertCanPrint(actor: Actor) {
  if (!canPrintLabels(actor)) throw new AppError("You don't have permission to print barcode labels", 403);
}

async function classify(actor: Actor, filter: Record<string, unknown>, requested: string[] | null): Promise<Omit<ReprintPlan, "receiptRef">> {
  const items = await Item.find(filter).select("code status locationId").sort({ code: 1 }).limit(2_000).lean();
  const found = new Map(items.map((item) => [item.code, item]));
  const names = new Map((await Location.find({ _id: { $in: items.map(({ locationId }) => locationId) } }, { name: 1 }).lean())
    .map((l) => [String(l._id), l.name]));
  const printable: string[] = [];
  const blocked: ReprintPlan["blocked"] = [];
  for (const key of requested ?? items.map((item) => item.code)) {
    const item = found.get(key);
    if (!item) blocked.push({ code: key, reason: "No piece with this barcode." });
    else if (!canAccessLocation(actor, String(item.locationId))) blocked.push({ code: key, reason: `At ${names.get(String(item.locationId)) ?? "another location"}, outside your locations.` });
    else if (!isReprintable(item.status)) blocked.push({ code: key, reason: reprintBlockReason(item.status) });
    else printable.push(key);
  }
  return { printable, blocked };
}

/** Read-only preview: which codes can be reprinted, and why the others cannot. */
export async function planReprint(actor: Actor, input: unknown): Promise<ReprintPlan> {
  assertCanPrint(actor);
  const data = planInput.parse(input);
  if ("receiptRef" in data) {
    await getReceiptSummary(actor, data.receiptRef); // 404 unless the receiving location is the actor's
    const plan = await classify(actor, { receiptRef: data.receiptRef }, null);
    // Pieces of this receipt now at other locations are not listed by code.
    const hidden = plan.blocked.filter(({ reason }) => reason.endsWith("outside your locations."));
    return {
      receiptRef: data.receiptRef, printable: plan.printable.slice(0, MAX_REPRINT_LABELS),
      blocked: [...plan.blocked.filter((b) => !hidden.includes(b)), ...(hidden.length ? [{ code: "", reason: `${hidden.length} piece(s) are now at locations outside yours.` }] : [])],
    };
  }
  const codes = [...new Set(data.codes)];
  return { receiptRef: null, ...(await classify(actor, { code: { $in: codes } }, codes)) };
}

/** Confirms a reprint: re-checks every code server-side and records it in the audit history. */
export async function recordReprint(actor: Actor, input: unknown) {
  assertCanPrint(actor);
  const data = reprintInput.parse(input);
  if (data.receiptRef) await getReceiptSummary(actor, data.receiptRef);
  const codes = [...new Set(data.codes)];
  const filter = { code: { $in: codes }, ...(data.receiptRef ? { receiptRef: data.receiptRef } : {}) };
  const { printable, blocked } = await classify(actor, filter, codes);
  if (blocked.length) {
    const sample = blocked.slice(0, 3).map((b) => `${b.code}: ${b.reason}`).join(" ");
    throw new AppError(`${blocked.length} selected label(s) cannot be reprinted. ${sample}`, 422);
  }
  await writeAudit(actor, {
    action: "labels.reprint", entity: "label", entityId: printable[0], reference: data.receiptRef ?? "",
    after: { source: data.source, count: printable.length, codes: printable, receiptRef: data.receiptRef ?? null },
  });
  return { codes: printable, href: labelBatches(printable)[0].href };
}

/** Labels page: only reprintable pieces at the actor's locations are drawn. */
export async function printableLabels(actor: Actor, codes: string[]) {
  type Label = { code: string; name: string; mrp: number };
  if (!codes.length || !canPrintLabels(actor)) return { items: [] as Label[], skipped: codes.length };
  const rows = await Item.aggregate<Label>([
    { $match: { ...locationFilter(actor), code: { $in: codes }, status: { $in: REPRINTABLE_STATUSES } } },
    { $project: { code: 1, productId: 1 } },
    { $lookup: {
      from: Product.collection.name, localField: "productId", foreignField: "_id", as: "product",
      pipeline: [{ $project: { _id: 0, name: 1, mrp: 1 } }],
    } },
    { $project: {
      _id: 0, code: 1, name: { $ifNull: [{ $first: "$product.name" }, ""] }, mrp: { $ifNull: [{ $first: "$product.mrp" }, 0] },
    } },
  ]);
  const byCode = new Map(rows.map((row) => [row.code, row]));
  const items = codes.flatMap((code) => byCode.has(code) ? [byCode.get(code)!] : []);
  return { items, skipped: codes.length - items.length };
}

export async function printableLabelCodes(actor: Actor, codes: string[]) {
  const { items, skipped } = await printableLabels(actor, codes);
  return { printable: items.map(({ code }) => code), skipped };
}
