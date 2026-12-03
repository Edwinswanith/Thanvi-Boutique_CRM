import { Types, type PipelineStage } from "mongoose";
import { Item, ITEM_STATUSES, type ItemStatus } from "@/models/Item";
import { Location } from "@/models/Location";
import { Product } from "@/models/Product";
import { Transfer } from "@/models/Transfer";
import { canAccessLocation, type Actor } from "@/server/actor";
import { assertLocation, locationFilter, oid } from "@/server/scope";
import { myLocations } from "./myLocations";

export interface StockRow {
  locationId: string;
  code: string;
  name: string;
  type: string;
  counts: Record<ItemStatus, number>;
  unshelved: number;
}

const emptyCounts = (): Record<ItemStatus, number> =>
  Object.fromEntries(ITEM_STATUSES.map((s) => [s, 0])) as Record<ItemStatus, number>;

function groupedStock(scope: Record<string, unknown>) {
  return Item.aggregate<{ _id: { l: Types.ObjectId; s: ItemStatus }; n: number }>([
      { $match: scope },
      { $group: {
        _id: { location: "$locationId", status: "$status", transfer: { $cond: [{ $eq: ["$status", "in_transit"] }, "$transferId", null] } },
        n: { $sum: 1 },
      } },
      // Closed shortages retain their item status for reconciliation. Incoming stock must be on an open shipment.
      { $lookup: {
        from: Transfer.collection.name, localField: "_id.transfer", foreignField: "_id", as: "shipment",
        pipeline: [{ $match: { status: "in_transit" } }, { $project: { toLocationId: 1 } }],
      } },
      { $match: { $or: [
        { "_id.status": { $ne: "in_transit" } },
        { $expr: { $in: ["$_id.location", "$shipment.toLocationId"] } },
      ] } },
      { $group: { _id: { l: "$_id.location", s: "$_id.status" }, n: { $sum: "$n" } } },
  ]);
}

/** Home needs the available total and stock still awaiting receipt. */
export async function dashboardStock(actor: Actor, locationId?: string) {
  const ids = (await myLocations(actor)).filter((location) => !locationId || location.id === locationId)
    .map(({ id }) => new Types.ObjectId(id));
  if (!ids.length) return null;
  const scope = { locationId: { $in: ids } };
  const [available, incoming] = await Promise.all([
    Item.countDocuments({ ...scope, status: "available" }),
    groupedStock({ ...scope, status: "in_transit" }),
  ]);
  return { available, incoming: incoming.reduce((total, row) => total + row.n, 0) };
}

/** Stock by location × status, derived from items (never stored). Scoped to the actor. */
export async function stockSummary(actor: Actor, locationId?: string): Promise<StockRow[]> {
  if (locationId && !canAccessLocation(actor, locationId)) return [];
  const selected = locationId ? oid(locationId, "location") : null;
  const scope = selected ? { locationId: selected } : locationFilter(actor);
  const locScope = selected ? { _id: selected } : locationFilter(actor, "_id");
  const [locations, grouped, unshelved] = await Promise.all([
    Location.find({ ...locScope, active: true }).sort({ type: 1, code: 1 }).lean(),
    groupedStock(scope),
    Item.aggregate<{ _id: Types.ObjectId; n: number }>([
      { $match: { ...scope, status: "available", binId: null } },
      { $group: { _id: "$locationId", n: { $sum: 1 } } },
    ]),
  ]);
  const unshelvedBy = new Map(unshelved.map((u) => [String(u._id), u.n]));
  return locations.map((loc) => {
    const counts = emptyCounts();
    for (const g of grouped) if (String(g._id.l) === String(loc._id)) counts[g._id.s] = g.n;
    return { locationId: String(loc._id), code: loc.code, name: loc.name, type: loc.type, counts, unshelved: unshelvedBy.get(String(loc._id)) ?? 0 };
  });
}

export interface ProductRow {
  id: string;
  sku: string;
  name: string;
  category: string;
  hsn: string;
  mrp: number;
  costPrice: number | null;
  photoId: string | null;
  available: number;
  sold: number;
  total: number;
}

/** Tests a candidate product against the actor's locations without fetching location-wide SKU lists. */
export function scopedProductStages(actor: Actor): PipelineStage[] {
  return actor.role.allLocations ? [] : productsWithPieces(locationFilter(actor));
}

function productsWithPieces(scope: Record<string, unknown>): PipelineStage[] {
  return [
    { $lookup: {
      from: Item.collection.name, localField: "_id", foreignField: "productId", as: "visiblePiece",
      pipeline: [{ $match: scope }, { $limit: 1 }, { $project: { _id: 1 } }],
    } },
    { $match: { "visiblePiece.0": { $exists: true } } },
    { $unset: "visiblePiece" },
  ];
}

/** Products with piece counts at the actor's locations, restricted to the requested page. */
export async function listProductPage(actor: Actor, q = "", requestedPage = 1, { availableAt }: { availableAt?: string } = {}) {
  if (availableAt) assertLocation(actor, availableAt);
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 && requestedPage <= 1_000_000 ? requestedPage : 1;
  const limit = availableAt ? 50 : 25;
  const search = q.trim()
    ? { $or: [{ sku: q.trim().toUpperCase() }, { name: { $regex: escapeRegex(q.trim()), $options: "i" } }, { category: { $regex: escapeRegex(q.trim()), $options: "i" } }] }
    : {};
  const scope = availableAt ? { locationId: oid(availableAt, "location") } : locationFilter(actor);
  type Row = Omit<ProductRow, "id" | "available" | "sold" | "total"> & { _id: Types.ObjectId; counts: { _id: ItemStatus; n: number }[] };
  const [result] = await Product.aggregate<{ rows: Row[]; count: { total: number }[] }>([
    { $match: search },
    { $project: {
      sku: 1, name: 1, category: 1, hsn: 1, mrp: 1, createdAt: 1, photoId: { $arrayElemAt: ["$photoIds", 0] },
      ...(actor.role.confidential ? { costPrice: 1 } : {}),
    } },
    ...(availableAt ? productsWithPieces({ ...scope, status: "available" }) : scopedProductStages(actor)),
    { $facet: {
      count: [{ $count: "total" }],
      rows: [
        { $sort: { createdAt: -1, _id: -1 } }, { $skip: (page - 1) * limit }, { $limit: limit },
        { $lookup: {
          from: Item.collection.name, localField: "_id", foreignField: "productId", as: "counts",
          pipeline: [{ $match: scope }, { $group: { _id: "$status", n: { $sum: 1 } } }],
        } },
        { $unset: "createdAt" },
      ],
    } },
  ]);
  const rows: ProductRow[] = result.rows.map(({ _id, counts, costPrice, photoId, ...product }) => {
    const of = (s: ItemStatus) => counts.find((c) => c._id === s)?.n ?? 0;
    return {
      ...product, id: String(_id), costPrice: costPrice ?? null, photoId: photoId ?? null,
      available: of("available"), sold: of("sold"), total: counts.reduce((sum, row) => sum + row.n, 0),
    };
  });
  return { rows, page, limit, total: result.count[0]?.total ?? 0 };
}

export async function listProducts(actor: Actor, q = ""): Promise<ProductRow[]> {
  return (await listProductPage(actor, q)).rows;
}

export function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
