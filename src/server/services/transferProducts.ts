import type { ClientSession, Types } from "mongoose";
import { z } from "zod";
import { AppError } from "@/lib/api";
import { objectId } from "@/lib/validation/inventory";
import { Item } from "@/models/Item";
import { Location } from "@/models/Location";
import { Product } from "@/models/Product";
import { can, type Actor } from "@/server/actor";
import { assertLocation, oid } from "@/server/scope";
import { escapeRegex } from "./stock";

export interface TransferLine {
  productId: string | null;
  sku: string;
  description: string;
  qty: number;
}

export interface TransferProduct {
  id: string;
  sku: string;
  name: string;
  category: string;
  photoId: string | null;
  available: number;
}

export const transferProductFields = "sku name category photoIds";

export async function productsForLines(lines: TransferLine[], session?: ClientSession) {
  const ids = lines.flatMap((line) => line.productId ? [line.productId] : []);
  const skus = lines.flatMap((line) => line.sku && !line.productId ? [line.sku] : []);
  const products = await Product.find({ $or: [{ _id: { $in: ids } }, { sku: { $in: skus } }] })
    .select(transferProductFields).session(session ?? null).lean();
  const byId = new Map(products.map((product) => [String(product._id), product]));
  const bySku = new Map(products.map((product) => [product.sku, product]));
  return lines.map((line) => {
    const product = line.productId ? byId.get(line.productId.toLowerCase()) : bySku.get(line.sku);
    return { ...line, product: product && (!line.sku || line.sku === product.sku) ? product : undefined };
  });
}

export async function availableCounts(sourceId: string, products: { _id: Types.ObjectId; sku: string }[], {
  session, reservedFor,
}: { session?: ClientSession; reservedFor?: string } = {}) {
  if (!products.length) return new Map<string, number>();
  const stock = reservedFor ? { status: "reserved", transferId: oid(reservedFor, "transfer") } : { status: "available" };
  const counts = Item.aggregate<{ _id: Types.ObjectId; available: number }>([
    { $match: { locationId: oid(sourceId, "location"), ...stock, $or: products.map(({ _id, sku }) => ({ productId: _id, sku })) } },
    { $group: { _id: "$productId", available: { $sum: 1 } } },
  ]);
  if (session) counts.session(session);
  return new Map((await counts).map((row) => [String(row._id), row.available]));
}

async function directStockLocation(actor: Actor, sourceId: string) {
  if (!can(actor, "transfers.direct")) throw new AppError("You don't have permission to send stock directly", 403);
  assertLocation(actor, sourceId);
  const locationId = oid(sourceId, "location");
  if (!(await Location.exists({ _id: locationId, active: true }))) throw new AppError("Sending location not found or inactive", 404);
  return locationId;
}

const availableProductQuery = z.object({ from: objectId, q: z.string().trim().max(80).default("") });

/** Returns a bounded list of products with actual available pieces at the sending location. */
export async function searchAvailableTransferProducts(actor: Actor, input: unknown): Promise<TransferProduct[]> {
  const { from, q } = availableProductQuery.parse(input);
  const locationId = await directStockLocation(actor, from.toLowerCase());
  const term = escapeRegex(q);
  const text = new RegExp(term, "i");
  return Item.aggregate<TransferProduct>([
    { $match: { locationId, status: "available" } },
    { $group: {
      _id: { productId: "$productId", sku: "$sku" }, available: { $sum: 1 },
      ...(q ? { barcodeMatch: { $max: { $regexMatch: { input: { $ifNull: ["$code", ""] }, regex: term, options: "i" } } } } : {}),
    } },
    { $lookup: {
      from: Product.collection.name, localField: "_id.productId", foreignField: "_id", as: "product",
      pipeline: [{ $project: { sku: 1, name: 1, category: 1, photoIds: 1 } }],
    } },
    { $unwind: "$product" },
    { $match: {
      $expr: { $eq: ["$_id.sku", "$product.sku"] },
      ...(q ? { $or: [{ "product.sku": text }, { "product.name": text }, { "product.category": text }, { barcodeMatch: true }] } : {}),
    } },
    { $sort: { "product.sku": 1 } }, { $limit: 15 },
    { $project: {
      _id: 0, id: { $toString: "$product._id" }, sku: "$product.sku", name: "$product.name", category: "$product.category",
      photoId: { $ifNull: [{ $first: "$product.photoIds" }, null] }, available: 1,
    } },
  ]);
}

export async function hasAvailableTransferPhoto(actor: Actor, sourceId: string, productId: string, photoId: string) {
  const locationId = await directStockLocation(actor, sourceId.toLowerCase());
  const product = await Product.findOne({ _id: productId, photoIds: photoId }).select("sku").lean();
  return Boolean(product && await Item.exists({ locationId, productId: product._id, sku: product.sku, status: "available" }));
}
