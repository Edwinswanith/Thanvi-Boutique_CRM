import type { Types } from "mongoose";
import { z } from "zod";
import { AppError } from "@/lib/api";
import { isBarcodeText, normalizeBarcode } from "@/lib/barcodeScan";
import { Item } from "@/models/Item";
import { Product } from "@/models/Product";
import { can, type Actor } from "@/server/actor";
import { locationFilter } from "@/server/scope";
import { lookupItem, type ItemView } from "./items";
import { getProductInventory, type ProductInventory } from "./productInventory";
import { escapeRegex, scopedProductStages } from "./stock";

/**
 * One search box for the Stock page: a piece barcode, an exact SKU, or words
 * from a product's name/category/colour/fabric. Read-only. Every branch goes
 * through the existing scoped services, so location, cost and vendor rules
 * are the same as on the piece and product pages.
 */

export const SEARCH_PAGE_SIZE = 8;
const MAX_TERMS = 6;

const searchInput = z.object({
  q: z.string().max(200).transform((s) => s.replace(/\s+/g, " ").trim())
    .pipe(z.string().min(1, "Enter a barcode, SKU or product name").max(80, "Search is too long")),
  page: z.coerce.number().int().min(1).max(1_000).catch(1).default(1),
});

export type SearchPiece = Omit<ItemView, "vendor"> & { vendor: ItemView["vendor"] | null };

export interface ProductMatch {
  id: string;
  sku: string;
  name: string;
  category: string;
  color: string;
  fabric: string;
  photoId: string | null;
  mrp: number;
  available: number;
}

export interface InventorySearchResult {
  query: string;
  /** Exact piece barcode at one of the actor's locations. */
  piece: SearchPiece | null;
  /** The barcode exists but the piece is not at the actor's locations (no location is revealed). */
  pieceOutsideScope: boolean;
  /** Exact SKU match the actor may open. */
  product: ProductInventory | null;
  /** Products whose SKU, name, category, colour or fabric contain every search word. */
  matches: { rows: ProductMatch[]; total: number; page: number; pages: number };
  canViewProducts: boolean;
}

/** Vendor names follow the vendor directory permission; cost is already stripped by `lookupItem`. */
export function canSeeVendor(actor: Actor) {
  return actor.role.confidential || can(actor, "vendors.view");
}

async function findPiece(actor: Actor, query: string): Promise<{ piece: SearchPiece | null; outside: boolean }> {
  const code = normalizeBarcode(query);
  if (!isBarcodeText(code)) return { piece: null, outside: false };
  try {
    const item = await lookupItem(actor, code);
    return { piece: { ...item, vendor: canSeeVendor(actor) ? item.vendor : null }, outside: false };
  } catch (error) {
    if (error instanceof AppError && error.status === 403) return { piece: null, outside: true };
    if (error instanceof AppError && error.status === 404) return { piece: null, outside: false };
    throw error;
  }
}

async function visibleSku(actor: Actor, productId: Types.ObjectId): Promise<ProductInventory | null> {
  try {
    return await getProductInventory(actor, String(productId));
  } catch (error) {
    // Not at the actor's locations: the existing product rules hide it.
    if (error instanceof AppError && error.status === 404) return null;
    throw error;
  }
}

function wordFilter(query: string) {
  const terms = query.split(" ").filter(Boolean).slice(0, MAX_TERMS);
  return {
    $and: terms.map((term) => {
      const re = { $regex: escapeRegex(term), $options: "i" };
      return { $or: [{ sku: re }, { name: re }, { category: re }, { color: re }, { fabric: re }] };
    }),
  };
}

async function findMatches(actor: Actor, query: string, page: number, exclude?: Types.ObjectId) {
  const scope = locationFilter(actor);
  const [result] = await Product.aggregate<{ rows: (Omit<ProductMatch, "id"> & { _id: Types.ObjectId })[]; count: { total: number }[] }>([
    { $match: { ...wordFilter(query), ...(exclude ? { _id: { $ne: exclude } } : {}) } },
    { $project: { sku: 1, name: 1, category: 1, color: 1, fabric: 1, mrp: 1, photoId: { $arrayElemAt: ["$photoIds", 0] } } },
    ...scopedProductStages(actor),
    { $facet: {
      count: [{ $count: "total" }],
      rows: [
        { $sort: { name: 1, sku: 1 } }, { $skip: (page - 1) * SEARCH_PAGE_SIZE }, { $limit: SEARCH_PAGE_SIZE },
        { $lookup: {
          from: Item.collection.name, localField: "_id", foreignField: "productId", as: "stock",
          pipeline: [{ $match: { ...scope, status: "available" } }, { $count: "quantity" }],
        } },
        { $set: { available: { $ifNull: [{ $first: "$stock.quantity" }, 0] } } },
        { $unset: "stock" },
      ],
    } },
  ]);
  const total = result.count[0]?.total ?? 0;
  return {
    total,
    page,
    pages: Math.max(1, Math.ceil(total / SEARCH_PAGE_SIZE)),
    rows: result.rows.map(({ _id, color, fabric, photoId, ...product }) => ({
      ...product, id: String(_id), color: color ?? "", fabric: fabric ?? "", photoId: photoId ?? null,
    })),
  };
}

async function searchProducts(actor: Actor, query: string, page: number) {
  const sku = normalizeBarcode(query);
  const found = isBarcodeText(sku) ? await Product.findOne({ sku }, { _id: 1 }).lean() : null;
  const [product, matches] = await Promise.all([
    found ? visibleSku(actor, found._id) : null,
    findMatches(actor, query, page, found?._id),
  ]);
  return { product, matches };
}

export async function searchInventory(actor: Actor, input: unknown): Promise<InventorySearchResult> {
  const { q, page } = searchInput.parse(input);
  const canViewProducts = can(actor, "products.view");
  const [{ piece, outside }, { product, matches }] = await Promise.all([
    findPiece(actor, q),
    canViewProducts ? searchProducts(actor, q, page) : { product: null, matches: { rows: [], total: 0, page: 1, pages: 1 } },
  ]);
  return { query: q, piece, pieceOutsideScope: outside, product, matches, canViewProducts };
}
