import { z } from "zod";
import { BARCODE_LENGTH_LIMIT, isBarcodeText, normalizeBarcode } from "@/lib/barcodeScan";
import { isCode39Safe, toCode39 } from "@/lib/code39";
import { MAX_NUMBER_SEQUENCE, NUMBERING_METHODS, NUMBERING_SEPARATORS, PIECE_ORDERS, SKU_LENGTH_LIMIT } from "@/lib/skuNumbering";

export const sequenceNumber = z.number().int().min(1).max(MAX_NUMBER_SEQUENCE);
const separator = z.enum(NUMBERING_SEPARATORS);
export const manualPieceCode = z.string().trim().max(BARCODE_LENGTH_LIMIT + 2).transform(normalizeBarcode)
  .refine(isBarcodeText, "Use 1–40 Code 39 characters (letters, numbers, space or - . $ / + %)")
  .refine(code => code !== "." && code !== "..", "A piece barcode cannot consist of just one or two periods");
export const customSku = z.string().transform(toCode39).pipe(z.string().min(1).max(SKU_LENGTH_LIMIT))
  .refine(isCode39Safe, "Use Code 39 characters in the SKU");
export const pieceFormatInput = z.strictObject({
  order: z.enum(PIECE_ORDERS), separator, digits: z.number().int().min(1).max(10), start: sequenceNumber,
});
export const numberingPolicySchema = z.strictObject({
  skuSeparator: z.union([z.literal(""), separator]),
  piece: pieceFormatInput,
  defaultMethod: z.enum(NUMBERING_METHODS),
  allowCustomSku: z.boolean(),
  allowManual: z.boolean(),
}).refine((p) => p.defaultMethod === "automatic" || p.allowCustomSku && (p.defaultMethod !== "manual" || p.allowManual), {
  path: ["defaultMethod"], message: "Enable this numbering method before setting it as the default",
});

export const receivingNumbering = z.discriminatedUnion("method", [
  z.strictObject({ method: z.literal("automatic") }),
  z.strictObject({ method: z.literal("custom-sku"), sku: customSku, piece: pieceFormatInput.optional() }),
  z.strictObject({ method: z.literal("manual"), sku: customSku.optional(), codes: z.array(manualPieceCode).max(500) }),
]);

export type ReceivingNumbering = z.input<typeof receivingNumbering>;
