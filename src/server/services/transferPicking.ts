import type { PipelineStage, Types } from "mongoose";
import { transferPieceQuerySchema } from "@/lib/validation/inventory";
import { Bin } from "@/models/Bin";
import { Item } from "@/models/Item";
import { Product } from "@/models/Product";
import type { Actor } from "@/server/actor";
import { oid } from "@/server/scope";
import { escapeRegex } from "./stock";
import { dispatchStockScope } from "./transfers";

export interface AvailableDispatchPiece {
  code: string;
  sku: string;
  name: string;
  binCode: string | null;
  zone: string;
  status: "available" | "reserved";
}

export interface DispatchPiecePage {
  rows: AvailableDispatchPiece[];
  total: number;
  page: number;
  limit: number;
}

const pageSize = 8;

function pieceDetails(locationId: Types.ObjectId): PipelineStage.FacetPipelineStage[] {
  return [
    { $lookup: {
      from: Product.collection.name, localField: "productId", foreignField: "_id", as: "product",
      pipeline: [{ $project: { name: 1 } }],
    } },
    { $lookup: {
      from: Bin.collection.name, localField: "binId", foreignField: "_id", as: "bin",
      pipeline: [{ $match: { locationId } }, { $project: { code: 1, zone: 1 } }],
    } },
    { $project: {
      _id: 0, code: 1, sku: 1, status: 1,
      name: { $ifNull: [{ $first: "$product.name" }, "$sku"] },
      binCode: { $ifNull: [{ $first: "$bin.code" }, null] },
      zone: { $ifNull: [{ $first: "$bin.zone" }, ""] },
    } },
  ];
}

export async function listDispatchPieces(actor: Actor, id: string, input: unknown): Promise<DispatchPiecePage> {
  const { locationId, stock, products } = await dispatchStockScope(actor, id);
  const { q, productId, storage, page } = transferPieceQuerySchema.parse(input);
  const product = productId ? oid(productId, "product") : null;
  const requested = products?.filter((entry) => !product || entry.productId.equals(product));
  if (requested?.length === 0) return { rows: [], total: 0, page, limit: pageSize };

  const eligibility = { locationId, ...stock, ...(requested ? { $or: requested } : product ? { productId: product } : {}) };
  const term = new RegExp(escapeRegex(q), "i");
  const search = {
    ...(q ? { $or: ["code", "sku", "name", "binCode", "zone"].map((field) => ({ [field]: term })) } : {}),
    ...(storage === "all" ? {} : { binCode: storage === "shelved" ? { $ne: null } : null }),
  };
  const filterByDetails = Boolean(q) || storage !== "all";
  const details = pieceDetails(locationId);
  const [result] = await Item.aggregate<{ rows: AvailableDispatchPiece[]; counts: { total: number }[] }>([
    { $match: eligibility },
    ...(filterByDetails ? [...details, { $match: search }] : []),
    { $facet: {
      rows: [
        { $sort: { sku: 1, code: 1 } }, { $skip: (page - 1) * pageSize }, { $limit: pageSize },
        ...(filterByDetails ? [] : details),
      ],
      counts: [{ $count: "total" }],
    } },
  ]);
  return { rows: result.rows, total: result.counts[0]?.total ?? 0, page, limit: pageSize };
}
