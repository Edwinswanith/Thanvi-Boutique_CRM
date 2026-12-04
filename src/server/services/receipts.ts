import { z } from "zod";
import { AppError } from "@/lib/api";
import { Bin } from "@/models/Bin";
import { Item } from "@/models/Item";
import { Location } from "@/models/Location";
import { Product } from "@/models/Product";
import { StockMovement } from "@/models/StockMovement";
import { Vendor } from "@/models/Vendor";
import { canAccessLocation, type Actor } from "@/server/actor";

/** What a goods receipt registered, read back from the saved records (never from the cleared form). */
export interface ReceiptSummary {
  receiptRef: string;
  receivedAt: string;
  receivedBy: string;
  /** The SKU already had stock from an earlier receipt. */
  restock: boolean;
  product: { id: string; sku: string; name: string; category: string; color: string; fabric: string; mrp: number; photoId: string | null };
  vendor: { code: string; name: string };
  location: { id: string; code: string; name: string };
  binCodes: string[];
  supplierReference?: string;
  /** Piece codes created by this receipt, in order. */
  codes: string[];
}

const receiptRef = z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9-]{0,39}$/, "Invalid receipt reference");

export async function getReceiptSummary(actor: Actor, input: string): Promise<ReceiptSummary> {
  const ref = receiptRef.parse(input);
  // The receive ledger rows are append-only, so they still describe the receipt after pieces move or sell.
  const rows = await StockMovement.find({ reference: ref, type: "receive" })
    .select("itemId code toLocationId toBinId actorName createdAt").sort({ _id: 1 }).lean();
  const first = rows[0];
  if (!first?.toLocationId || !canAccessLocation(actor, String(first.toLocationId))) throw new AppError("Receipt not found", 404);
  const piece = await Item.findById(first.itemId).select("productId vendorId supplierReference").lean();
  if (!piece) throw new AppError("Receipt not found", 404);
  const binIds = [...new Set(rows.flatMap(({ toBinId }) => toBinId ? [String(toBinId)] : []))];
  const [product, vendor, location, bins, restock] = await Promise.all([
    Product.findById(piece.productId).select("sku name category color fabric mrp photoIds").lean(),
    Vendor.findById(piece.vendorId).select("code name").lean(),
    Location.findById(first.toLocationId).select("code name").lean(),
    binIds.length ? Bin.find({ _id: { $in: binIds } }).select("code").lean() : [],
    Item.exists({ productId: piece.productId, receiptRef: { $ne: ref }, createdAt: { $lt: first.createdAt } }),
  ]);
  if (!product) throw new AppError("Receipt not found", 404);
  return {
    receiptRef: ref,
    receivedAt: first.createdAt.toISOString(),
    receivedBy: first.actorName ?? "",
    restock: Boolean(restock),
    product: {
      id: String(product._id), sku: product.sku, name: product.name, category: product.category,
      color: product.color ?? "", fabric: product.fabric ?? "", mrp: product.mrp, photoId: product.photoIds?.[0] ?? null,
    },
    vendor: { code: vendor?.code ?? "", name: vendor?.name ?? "Vendor unavailable" },
    location: { id: String(first.toLocationId), code: location?.code ?? "", name: location?.name ?? "" },
    binCodes: bins.map(({ code }) => code).sort(),
    ...(piece.supplierReference ? { supplierReference: piece.supplierReference } : {}),
    codes: rows.map(({ code }) => code),
  };
}
