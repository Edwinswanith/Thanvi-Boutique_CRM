import mongoose, { Types } from "mongoose";
import { cache } from "react";
import { z } from "zod";
import { AppError } from "@/lib/api";
import { binLookupCode } from "@/lib/validation/inventory";
import { isReprintable, MAX_REPRINT_LABELS, REPRINTABLE_STATUSES } from "@/lib/pieceLabels";
import { isOwnerAdmin } from "@/lib/rbac/permissions";
import { Bin } from "@/models/Bin";
import { Item, ITEM_STATUSES, type ItemStatus } from "@/models/Item";
import { Location } from "@/models/Location";
import { Product } from "@/models/Product";
import { can, type Actor } from "@/server/actor";
import { locationFilter, oid } from "@/server/scope";
import { writeAudit } from "./audit";
import { deletePhotos, savePhoto } from "./files";
import { myLocations } from "./myLocations";
import { escapeRegex } from "./stock";

/**
 * Product-level inventory workspace: one SKU's physical pieces within the
 * actor's locations. Everything is derived from item records; cost is only
 * returned to confidential roles.
 */

export type StatusCounts = Record<ItemStatus, number>;

export interface ProductHeader {
  id: string;
  sku: string;
  name: string;
  category: string;
  hsn: string;
  color: string;
  fabric: string;
  mrp: number;
  costPrice: number | null;
  photoIds: string[];
  description: string;
  createdAt: string;
}

export interface LocationStock {
  id: string;
  code: string;
  name: string;
  type: string;
  counts: StatusCounts;
  /** Pieces held here (available, on hold, damaged, returned) by storage bin; bin code "" = not shelved. */
  bins: { code: string; pieces: number }[];
}

export interface ProductInventory {
  product: ProductHeader;
  canAddPhoto: boolean;
  /** "company" for all-location roles, otherwise the assigned locations. */
  scope: { kind: "company" | "assigned"; locations: string[] };
  totals: StatusCounts;
  locations: LocationStock[];
}

const emptyCounts = (): StatusCounts => Object.fromEntries(ITEM_STATUSES.map((s) => [s, 0])) as StatusCounts;

/** Who can reprint tags: the people who receive stock or manage it. */
export function canPrintLabels(actor: Actor) {
  return can(actor, "inventory.create") || can(actor, "inventory.edit");
}

/** The product, if the actor may see it: all-location roles always, others only with pieces at their locations. */
export const visibleProduct = cache(async (actor: Actor, productId: string) => {
  const id = oid(productId, "product");
  const [product, held] = await Promise.all([
    Product.findById(id).select("sku name category hsn mrp color fabric photoIds description createdAt" + (actor.role.confidential ? " costPrice" : "")).lean(),
    actor.role.allLocations ? true : Item.exists({ productId: id, ...locationFilter(actor) }),
  ]);
  if (!product || !held) throw new AppError("Product not found", 404);
  return product;
});

async function canUploadProductPhoto(actor: Actor, productId: Types.ObjectId): Promise<boolean> {
  if (!can(actor, "products.edit") || !can(actor, "products.view") || !can(actor, "inventory.view")) return false;
  if (isOwnerAdmin(actor.role)) return true;
  const canReceiveTransfers = can(actor, "transfers.receive");
  const canReceiveFromVendors = can(actor, "inventory.create");
  if (!canReceiveTransfers && !canReceiveFromVendors) return false;
  const receivingLocations = (await myLocations(actor, ["godown"]))
    .filter((location) => canReceiveTransfers || location.acceptsVendorStock)
    .map(({ id }) => new Types.ObjectId(id));
  // A dispatched item already points to its destination. Wait for the receipt before enabling uploads there.
  return receivingLocations.length > 0 && Boolean(await Item.exists({
    productId, locationId: { $in: receivingLocations }, status: { $nin: ["in_transit", "missing"] },
  }));
}

export async function addMissingProductPhoto(actor: Actor, productId: string, file: File) {
  const id = oid(productId, "product");
  if (!await canUploadProductPhoto(actor, id)) throw new AppError("Only authorized godown staff can add the photo after receiving stock.", 403);
  const product = await visibleProduct(actor, productId);
  if (product.photoIds?.length) throw new AppError("This product already has a photo.", 409);

  const photoId = await savePhoto(file, actor.id);
  try {
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        const updated = await Product.updateOne({ _id: id, "photoIds.0": { $exists: false } }, { $set: { photoIds: [photoId] } }, { session });
        if (!updated.modifiedCount) throw new AppError("This product already has a photo.", 409);
        await writeAudit(actor, { action: "product.photo.add", entity: "product", entityId: productId, reference: product.sku, after: { photoId } }, session);
      });
    } finally {
      await session.endSession();
    }
    return { id: photoId };
  } catch (error) {
    // Delete the upload only when the database confirms it is unattached.
    const attached = await Product.exists({ _id: id, photoIds: photoId }).catch(() => undefined);
    if (attached === null) await deletePhotos([photoId]);
    throw error;
  }
}

export async function getProductInventory(actor: Actor, productId: string): Promise<ProductInventory> {
  const product = await visibleProduct(actor, productId);
  const scope = { productId: product._id, ...locationFilter(actor) };
  const [grouped, binned, assigned, canAddPhoto] = await Promise.all([
    Item.aggregate<{ _id: { l: Types.ObjectId; s: ItemStatus }; n: number }>([
      { $match: scope }, { $group: { _id: { l: "$locationId", s: "$status" }, n: { $sum: 1 } } },
    ]),
    Item.aggregate<{ _id: { l: Types.ObjectId; b: Types.ObjectId | null }; n: number }>([
      { $match: { ...scope, status: { $in: [...REPRINTABLE_STATUSES] } } },
      { $group: { _id: { l: "$locationId", b: "$binId" }, n: { $sum: 1 } } },
    ]),
    actor.role.allLocations ? [] : Location.find(locationFilter(actor, "_id"), { name: 1 }).sort({ name: 1 }).lean(),
    product.photoIds?.length ? false : canUploadProductPhoto(actor, product._id),
  ]);
  const locationIds = [...new Set(grouped.map(({ _id }) => String(_id.l)))];
  const [locations, bins] = await Promise.all([
    Location.find({ _id: { $in: locationIds } }, { code: 1, name: 1, type: 1 }).sort({ type: 1, code: 1 }).lean(),
    Bin.find({ _id: { $in: binned.flatMap(({ _id }) => _id.b ? [_id.b] : []) } }, { code: 1 }).lean(),
  ]);
  const binCode = new Map(bins.map((b) => [String(b._id), b.code]));
  const totals = emptyCounts();
  for (const g of grouped) totals[g._id.s] += g.n;
  return {
    canAddPhoto,
    product: {
      id: String(product._id), sku: product.sku, name: product.name, category: product.category, hsn: product.hsn,
      color: product.color ?? "", fabric: product.fabric ?? "", mrp: product.mrp,
      costPrice: actor.role.confidential ? (product.costPrice ?? null) : null,
      photoIds: product.photoIds ?? [], description: product.description ?? "", createdAt: product.createdAt.toISOString(),
    },
    scope: { kind: actor.role.allLocations ? "company" : "assigned", locations: assigned.map(({ name }) => name) },
    totals,
    locations: locations.map((loc) => {
      const counts = emptyCounts();
      for (const g of grouped) if (String(g._id.l) === String(loc._id)) counts[g._id.s] = g.n;
      const here = binned.filter(({ _id }) => String(_id.l) === String(loc._id))
        .map(({ _id, n }) => ({ code: _id.b ? binCode.get(String(_id.b)) ?? "?" : "", pieces: n }))
        .sort((a, b) => (a.code || "~").localeCompare(b.code || "~"));
      return { id: String(loc._id), code: loc.code, name: loc.name, type: loc.type, counts, bins: here };
    }),
  };
}

export const PIECES_PER_PAGE = 25;

const pieceFilters = z.object({
  q: z.string().trim().toUpperCase().max(40).default(""),
  location: z.string().regex(/^[a-f0-9]{24}$/i).optional().catch(undefined),
  bin: binLookupCode,
  status: z.enum(ITEM_STATUSES).optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(10_000).catch(1).default(1),
});
export type PieceFilters = z.infer<typeof pieceFilters>;

export interface PieceRow {
  code: string;
  status: ItemStatus;
  location: { id: string; name: string };
  bin: string;
  receiptRef: string;
  reprintable: boolean;
}

export interface PiecePage {
  filters: PieceFilters;
  rows: PieceRow[];
  total: number;
  pages: number;
  /** Every reprintable piece matching the filters (the "select all" scope), capped at one sheet. */
  reprintableCodes: string[];
  reprintableTotal: number;
  options: { locations: { id: string; name: string }[]; bins: string[] };
}

async function pieceMatch(actor: Actor, productId: Types.ObjectId, f: PieceFilters) {
  const match: Record<string, unknown> = { productId, ...locationFilter(actor) };
  if (f.location) match.locationId = new Types.ObjectId(f.location);
  if (f.status) match.status = f.status;
  if (f.q) match.code = { $regex: escapeRegex(f.q) };
  if (f.bin) {
    const bins = await Bin.find({ code: f.bin, ...(f.location ? { locationId: f.location } : {}) }, { _id: 1 }).lean();
    match.binId = { $in: bins.map(({ _id }) => _id) };
  }
  return { $and: [match, ...(f.location ? [locationFilter(actor)] : [])] };
}

/** One page of the product's pieces with search and filters, scoped to the actor's locations. */
export async function listProductPieces(actor: Actor, productId: string, input: unknown): Promise<PiecePage> {
  const product = await visibleProduct(actor, productId);
  const filters = pieceFilters.parse(input ?? {});
  const match = await pieceMatch(actor, product._id, filters);
  const printable = canPrintLabels(actor) ? { $and: [match, { status: { $in: [...REPRINTABLE_STATUSES] } }] } : null;
  const [total, items, reprintable, reprintableTotal, locationIds, binIds] = await Promise.all([
    Item.countDocuments(match),
    Item.find(match).select("code status locationId binId receiptRef").sort({ code: 1 })
      .skip((filters.page - 1) * PIECES_PER_PAGE).limit(PIECES_PER_PAGE).lean(),
    printable ? Item.find(printable).select("code").sort({ code: 1 }).limit(MAX_REPRINT_LABELS).lean() : [],
    printable ? Item.countDocuments(printable) : 0,
    Item.distinct("locationId", { productId: product._id, ...locationFilter(actor) }),
    Item.distinct("binId", { productId: product._id, ...locationFilter(actor), binId: { $ne: null } }),
  ]);
  const [locations, bins] = await Promise.all([
    Location.find({ _id: { $in: locationIds } }, { name: 1 }).sort({ name: 1 }).lean(),
    Bin.find({ _id: { $in: [...binIds, ...items.flatMap(({ binId }) => binId ? [binId] : [])] } }, { code: 1 }).lean(),
  ]);
  const locName = new Map(locations.map((l) => [String(l._id), l.name]));
  const binCode = new Map(bins.map((b) => [String(b._id), b.code]));
  return {
    filters,
    total,
    pages: Math.max(1, Math.ceil(total / PIECES_PER_PAGE)),
    rows: items.map((item) => ({
      code: item.code, status: item.status,
      location: { id: String(item.locationId), name: locName.get(String(item.locationId)) ?? "" },
      bin: item.binId ? binCode.get(String(item.binId)) ?? "" : "",
      receiptRef: item.receiptRef ?? "",
      reprintable: canPrintLabels(actor) && isReprintable(item.status),
    })),
    reprintableCodes: reprintable.map(({ code }) => code),
    reprintableTotal,
    options: {
      locations: locations.map((l) => ({ id: String(l._id), name: l.name })),
      bins: [...new Set(bins.filter((b) => binIds.some((id) => String(id) === String(b._id))).map((b) => b.code))].sort(),
    },
  };
}
