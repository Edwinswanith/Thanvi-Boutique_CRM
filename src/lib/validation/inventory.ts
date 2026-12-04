import { z } from "zod";
import { isCode39Safe } from "@/lib/code39";
import { MAX_TRANSFER_PIECES } from "@/lib/transferKind";
import { TRANSFER_REASON_DETAIL_MAX, TRANSFER_REASONS } from "@/lib/transferReasons";
import { receivingNumbering } from "./skuNumbering";

export const objectId = z.string().regex(/^[a-f0-9]{24}$/i, "Invalid id");
const rupees = z.number().min(0).max(10_000_000);
const MAX_BIN_PREFIX_LENGTH = 20;
const binCode = z
  .string()
  .trim()
  .toUpperCase()
  .min(1)
  .max(MAX_BIN_PREFIX_LENGTH)
  .refine(isCode39Safe, "Use A–Z, 0–9 and - only");

// Grid codes append the rack and shelf to the prefix (up to "50-S20").
export const binLookupCode = z.string().trim().toUpperCase().max(MAX_BIN_PREFIX_LENGTH + "50-S20".length).default("");

export function normalizeVendorPhone(value: string): string {
  const phone = value.replace(/[\s().-]/g, "");
  if (!phone) return value.trim();
  const indianNumber = /^(?:0|91)?([1-9]\d{9})$/.exec(phone);
  return indianNumber ? `+91${indianNumber[1]}` : phone;
}

export const vendorCreateSchema = z.object({
  name: z.string().trim().min(2, "Enter a vendor name with at least 2 characters.").max(120),
  contactName: z.string().trim().max(80).default(""),
  phone: z.string().trim().max(32).transform(normalizeVendorPhone)
    .refine((phone) => phone === "" || (/^\+[1-9]\d{6,14}$/.test(phone) && (!phone.startsWith("+91") || /^\+91[1-9]\d{9}$/.test(phone))),
      "Enter a valid mobile number with its country code.")
    .default(""),
  email: z.string().trim().toLowerCase().pipe(z.union([z.literal(""), z.email()], { error: "Enter a valid email address." })).default(""),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .refine((v) => v === "" || /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(v), "Enter a valid 15-character GSTIN.")
    .default(""),
  address: z.string().trim().max(300).default(""),
});

export const binCreateSchema = z.object({
  locationId: objectId,
  code: binCode,
  zone: z.string().trim().max(40).default(""),
  description: z.string().trim().max(200).default(""),
});

/** Generates a rack × shelf grid, e.g. R1-S1 … R4-S5. */
export const binGridSchema = z.object({
  locationId: objectId,
  prefix: binCode.default("R"),
  racks: z.number().int().min(1).max(50),
  shelves: z.number().int().min(1).max(20),
  zone: z.string().trim().max(40).default(""),
});

export const numberingPreviewSchema = z.object({
  locationId: objectId,
  quantity: z.number().int().min(1).max(500),
  existingSku: z.string().trim().toUpperCase().min(1).max(40).refine(isCode39Safe, "Invalid SKU").optional(),
  numbering: receivingNumbering.optional(),
});

const receiptFields = numberingPreviewSchema.omit({ existingSku: true }).extend({
  vendorId: objectId,
  binId: objectId.nullable().default(null),
  costPrice: rupees.nullable().default(null),
  description: z.string().trim().max(500).default(""),
  supplierReference: z.string().trim().max(100).optional(),
});

export const receiveSchema = z.union([receiptFields.extend({
  existingSku: z.string().trim().toUpperCase().min(1).max(40).refine(isCode39Safe, "Invalid SKU"),
}), receiptFields.extend({
  existingSku: z.undefined().optional(),
  name: z.string().trim().min(2).max(120),
  category: z.string().trim().min(2).max(60),
  hsn: z.string().trim().regex(/^\d{4,8}$/, "HSN must be 4–8 digits"),
  mrp: rupees.refine((v) => v > 0, "MRP is required"),
  color: z.string().trim().max(40).default(""),
  fabric: z.string().trim().max(60).default(""),
  photoIds: z.array(z.string().regex(/^[a-f0-9]{24}$/i)).max(6).default([]),
})]);

export const moveBinSchema = z.object({ binId: objectId.nullable() });

export { MAX_TRANSFER_PIECES };

const transferLines = z.array(z.object({
  productId: objectId.nullable().default(null),
  sku: z.string().trim().toUpperCase().max(30).default(""),
  description: z.string().trim().max(200).default(""),
  qty: z.number().int().min(1).max(MAX_TRANSFER_PIECES),
})).max(100);

export const transferRequestSchema = z.object({
  fromLocationId: objectId,
  toLocationId: objectId,
  note: z.string().trim().max(500).default(""),
  lines: transferLines.default([]),
  /** Direct transfer: the source location creates it already approved. */
  direct: z.boolean().default(false),
  planned: z.boolean().default(false),
  /** Structured reason, direct transfers only. Checked against the location types in the service. */
  reason: z.enum(TRANSFER_REASONS).optional(),
  reasonDetail: z.string().trim().max(TRANSFER_REASON_DETAIL_MAX).default(""),
}).superRefine((data, ctx) => {
  if (data.planned && !data.direct) ctx.addIssue({ code: "custom", path: ["planned"], message: "Product planning applies to direct transfers only" });
  if (data.planned && !data.reason) ctx.addIssue({ code: "custom", path: ["reason"], message: "Select a reason for this transfer plan" });
  if (data.direct && !data.planned && data.lines.length) ctx.addIssue({ code: "custom", path: ["lines"], message: "Choose Continue to barcode verification to send the selected products" });
  if (data.reason && !data.direct) ctx.addIssue({ code: "custom", path: ["reason"], message: "A transfer reason applies to direct transfers only" });
  if (data.reason === "other" && !data.reasonDetail) ctx.addIssue({ code: "custom", path: ["reasonDetail"], message: "Specify the reason for this transfer" });
});

export const updateTransferPlanSchema = z.object({
  planVersion: z.number().int().positive(),
  lines: transferLines,
});

export const codesSchema = z.object({
  codes: z.array(z.string().trim().toUpperCase().min(1).max(40)).min(1).max(500),
  binId: objectId.nullable().default(null),
});

export const transferPieceQuerySchema = z.object({
  q: z.string().trim().max(80).default(""),
  productId: objectId.optional(),
  storage: z.enum(["all", "shelved", "unshelved"]).default("all"),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
});

export type VendorCreate = z.infer<typeof vendorCreateSchema>;
export type ReceiveInput = z.infer<typeof receiveSchema>;
export type TransferRequestInput = z.infer<typeof transferRequestSchema>;
