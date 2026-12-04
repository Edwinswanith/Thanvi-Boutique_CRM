import type { ClientSession, Types } from "mongoose";
import type { z } from "zod";
import { AppError } from "@/lib/api";
import { isBarcodeText } from "@/lib/barcodeScan";
import { isOwnerAdmin } from "@/lib/rbac/permissions";
import {
  DEFAULT_NUMBERING, LEGACY_PIECE_FORMAT, MAX_NUMBER_SEQUENCE, SKU_LENGTH_LIMIT, formatPiece, formatSku, pieceSequenceNumber,
  type NumberingPolicy, type PieceSequence,
} from "@/lib/skuNumbering";
import type { numberingPreviewSchema } from "@/lib/validation/inventory";
import { numberingPolicySchema } from "@/lib/validation/skuNumbering";
import { Item } from "@/models/Item";
import { NumberSeries } from "@/models/NumberSeries";
import { Product } from "@/models/Product";
import { StockMovement } from "@/models/StockMovement";
import { can, type Actor } from "@/server/actor";

type NumberingInput = z.output<typeof numberingPreviewSchema>;

export function inventoryPolicy(stored: unknown): NumberingPolicy {
  return stored == null ? DEFAULT_NUMBERING : numberingPolicySchema.parse(stored);
}

async function skuSeries(session?: ClientSession) {
  const series = await NumberSeries.findOne({ key: "sku" }).session(session ?? null).lean();
  if (!series) throw new AppError("The product SKU series is not configured", 500);
  return { ...series, policy: inventoryPolicy(series.inventoryNumbering) };
}

function receivingOptions(actor: Actor, policy: NumberingPolicy) {
  const eligible = can(actor, "inventory.create") && (isOwnerAdmin(actor.role) || can(actor, "products.create"));
  return { defaultMethod: eligible ? policy.defaultMethod : "automatic" as const,
    allowCustomSku: eligible && policy.allowCustomSku, allowManual: eligible && policy.allowManual, piece: policy.piece };
}

export async function getReceivingNumbering(actor: Actor) {
  return receivingOptions(actor, (await skuSeries()).policy);
}

/** Both namespaces participate in stock lookup. Include ledger-only historical codes. */
export async function occupiedIdentifiers(codes: readonly string[], session?: ClientSession): Promise<Set<string>> {
  const match = { $in: codes };
  const skus = await Product.distinct("sku", { sku: match }).session(session ?? null);
  const items = await Item.distinct("code", { code: match }).session(session ?? null);
  const historical = await StockMovement.distinct("code", { code: match }).session(session ?? null);
  return new Set([...skus, ...items, ...historical]);
}

async function legacySequence(sku: string, productId: Types.ObjectId, session?: ClientSession): Promise<PieceSequence> {
  const prefix = (sku + "-").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const oldItems = await Item.distinct("code", { productId }).session(session ?? null);
  const history = await StockMovement.distinct("code", { code: new RegExp(`^${prefix}[0-9]+$`) }).session(session ?? null);
  const highest = [...oldItems, ...history].reduce((last, code) => {
    const number = pieceSequenceNumber(code, sku, LEGACY_PIECE_FORMAT);
    return number <= MAX_NUMBER_SEQUENCE ? Math.max(last, number) : last;
  }, 0);
  return { ...LEGACY_PIECE_FORMAT, next: highest + 1 };
}

async function availablePieces(sku: string, sequence: PieceSequence, quantity: number, session?: ClientSession) {
  const codes: string[] = [];
  let next = sequence.next;
  while (codes.length < quantity) {
    const size = Math.min(quantity - codes.length, MAX_NUMBER_SEQUENCE + 1 - next);
    if (size < 1) throw new AppError(`The piece sequence for ${sku} is exhausted`, 422);
    const candidates = Array.from({ length: size }, (_, i) => formatPiece(sku, next + i, sequence));
    if (candidates.some(code => !isBarcodeText(code))) throw new AppError("The generated barcode must fit in 40 Code 39 characters. Use a shorter SKU or fewer digits.", 422);
    const occupied = await occupiedIdentifiers(candidates, session);
    codes.push(...candidates.filter(code => !occupied.has(code)));
    next += size;
  }
  return { codes, next };
}

/** A read-only calculation. The receiving transaction repeats it after taking the receipt counter. */
export async function planReceiptNumbering(actor: Actor, input: NumberingInput, session?: ClientSession) {
  const series = await skuSeries(session);
  const rules = receivingOptions(actor, series.policy);
  const numbering = input.numbering ?? { method: "automatic" };
  const manual = numbering.method === "manual";
  const custom = numbering.method === "custom-sku" || (manual && !input.existingSku);
  if (custom && !rules.allowCustomSku) throw new AppError("Custom SKUs are disabled for your account", 403);
  if (manual && !rules.allowManual) throw new AppError("Manual barcodes are disabled for your account", 403);
  if (input.existingSku && (numbering.method === "custom-sku" || manual && numbering.sku)) {
    throw new AppError("A restock keeps the existing SKU and automatic barcode format", 422);
  }

  const existing = input.existingSku ? await Product.findOne({ sku: input.existingSku }).session(session ?? null).lean() : null;
  if (input.existingSku && !existing) throw new AppError("SKU not found. Check the existing product's SKU.", 404);
  let sku = existing?.sku ?? (numbering.method !== "automatic" ? numbering.sku : undefined);
  let nextSku = series.next;
  if (custom && !sku) throw new AppError("Enter a custom product SKU", 422);
  if (!sku) {
    while (nextSku <= MAX_NUMBER_SEQUENCE) {
      const candidate = formatSku(series.prefix ?? "", nextSku++, series.padding ?? 4, series.policy.skuSeparator);
      if (!isBarcodeText(candidate) || candidate.length > SKU_LENGTH_LIMIT) throw new AppError("The automatic SKU format is invalid. Review Numbering settings.", 422);
      if (!(await occupiedIdentifiers([candidate], session)).size) { sku = candidate; break; }
    }
    if (!sku) throw new AppError("The automatic SKU sequence is exhausted", 422);
  } else if (!existing && (await occupiedIdentifiers([sku], session)).size) {
    throw new AppError(`SKU ${sku} already exists as a product SKU or a piece barcode`, 409);
  }

  const { start, ...format } = (numbering.method === "custom-sku" ? numbering.piece : undefined) ?? rules.piece;
  const sequence: PieceSequence = existing
    ? existing.pieceNumbering ? { ...existing.pieceNumbering } : await legacySequence(sku, existing._id, session)
    : { ...format, next: start };
  if (!existing && !isBarcodeText(formatPiece(sku, MAX_NUMBER_SEQUENCE, sequence))) {
    throw new AppError("The automatic piece format must fit within 40 Code 39 characters. Use a shorter SKU or fewer digits.", 422);
  }
  let codes: string[];
  if (manual) {
    codes = numbering.codes;
    if (codes.length !== input.quantity) throw new AppError(`Enter exactly ${input.quantity} individual barcodes`, 422);
    const seen = new Set<string>();
    for (const [index, code] of codes.entries()) {
      if (seen.has(code)) throw new AppError(`Barcode ${code} is repeated at piece ${index + 1}`, 422);
      if (code === sku) throw new AppError(`Barcode ${code} is the product SKU. Enter a separate piece barcode.`, 409);
      seen.add(code);
    }
    const taken = await occupiedIdentifiers(codes, session);
    const conflict = codes.find(code => taken.has(code));
    if (conflict) throw new AppError(`Barcode ${conflict} already belongs to a product or a physical piece`, 409);
    for (const code of codes) {
      const number = pieceSequenceNumber(code, sku, sequence);
      if (number <= MAX_NUMBER_SEQUENCE) sequence.next = Math.max(sequence.next, number + 1);
    }
  } else {
    const allocation = await availablePieces(sku, sequence, input.quantity, session);
    codes = allocation.codes;
    sequence.next = allocation.next;
  }
  return { sku, codes, sequence, existing, nextSku, seriesId: series._id, previousSkuNext: series.next };
}
