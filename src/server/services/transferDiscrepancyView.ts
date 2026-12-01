import { PIECE_STATUS_TEXT, type DiscrepancyResolution } from "@/lib/transferDiscrepancy";
import { Bin } from "@/models/Bin";
import { Item } from "@/models/Item";
import { Location, type LocationType } from "@/models/Location";
import { Product } from "@/models/Product";
import { StockMovement } from "@/models/StockMovement";
import { canAccessLocation, type Actor } from "@/server/actor";
import { locationFilter } from "@/server/scope";
import type { TransferView } from "./transfers";

/** How the piece came out of the receipt. */
export type ReceiptState = "received" | "missing" | "late" | "unexpected";

export interface DiscrepancyPiece {
  code: string;
  receipt: ReceiptState;
  productName: string;
  sku: string;
  photoId: string | null;
  status: string | null;
  statusText: string;
  locationName: string;
  binCode: string;
  /** The stock record still points at this transfer (the piece is waiting to be resolved). */
  heldByTransfer: boolean;
  lastMovement: { type: string; at: string; by: string; from: string; to: string } | null;
  resolution: DiscrepancyResolution | null;
}

export interface LocationOption {
  id: string;
  code: string;
  name: string;
  type: LocationType | null;
}

export interface DiscrepancyDetails {
  pieces: DiscrepancyPiece[];
  locations: LocationOption[];
}

function receiptState(transfer: TransferView, code: string, received: boolean): ReceiptState {
  const short = transfer.shortCodes.includes(code);
  if (short) return received ? "late" : "missing";
  return received ? "received" : "missing";
}

async function lastMovements(codes: string[]) {
  if (!codes.length) return new Map<string, Awaited<ReturnType<typeof movementRows>>[number]>();
  const rows = await movementRows(codes);
  const latest = new Map<string, (typeof rows)[number]>();
  for (const row of rows) if (!latest.has(row.code)) latest.set(row.code, row);
  return latest;
}

function movementRows(codes: string[]) {
  return StockMovement.find({ code: { $in: codes } }).sort({ createdAt: -1, _id: -1 }).limit(codes.length * 20)
    .select("code type fromLocationId toLocationId actorName createdAt").lean();
}

/** Everything the discrepancy page shows about each affected piece, from the live stock records. */
export async function describeDiscrepancy(actor: Actor, transfer: TransferView): Promise<DiscrepancyDetails> {
  const codes = [...transfer.items.map(({ code }) => code), ...transfer.excessCodes];
  const [items, movements, locations] = await Promise.all([
    Item.find({ code: { $in: codes } }).select("code productId sku status locationId binId transferId").lean(),
    lastMovements(transfer.shortCodes),
    Location.find({ active: true, ...locationFilter(actor, "_id") }, { code: 1, name: 1, type: 1 }).sort({ name: 1 }).lean(),
  ]);
  const [products, bins, places] = await Promise.all([
    Product.find({ _id: { $in: items.map(({ productId }) => productId) } }).select("name photoIds").lean(),
    Bin.find({ _id: { $in: items.flatMap(({ binId }) => binId ? [binId] : []) } }).select("code").lean(),
    Location.find({
      _id: { $in: [...items.map(({ locationId }) => locationId), ...[...movements.values()].flatMap((m) => [m.fromLocationId, m.toLocationId])] },
    }, { name: 1 }).lean(),
  ]);
  const byCode = new Map(items.map((item) => [item.code, item]));
  const productById = new Map(products.map((product) => [String(product._id), product]));
  const binName = new Map(bins.map((bin) => [String(bin._id), bin.code]));
  const placeName = (id: unknown) => places.find((place) => String(place._id) === String(id))?.name ?? "";
  const resolutionByCode = new Map(transfer.resolutions.map((r) => [r.code, r]));
  const shipped = transfer.items.map(({ code, received }) => ({ code, receipt: receiptState(transfer, code, received) }));
  const unexpected = transfer.excessCodes.map((code) => ({ code, receipt: "unexpected" as const }));

  const pieces = [...shipped, ...unexpected].map(({ code, receipt }): DiscrepancyPiece => {
    const item = byCode.get(code);
    const product = item ? productById.get(String(item.productId)) : undefined;
    const movement = movements.get(code);
    return {
      code, receipt,
      productName: product?.name ?? "Product details unavailable",
      sku: item?.sku ?? "",
      // Transfer-scoped photos cover shipped pieces only.
      photoId: receipt === "unexpected" ? null : product?.photoIds?.[0] ?? null,
      status: item?.status ?? null,
      statusText: item ? PIECE_STATUS_TEXT[item.status] ?? item.status : "No stock record found",
      locationName: item ? placeName(item.locationId) : "",
      binCode: item?.binId ? binName.get(String(item.binId)) ?? "" : "",
      heldByTransfer: Boolean(item?.transferId && String(item.transferId) === transfer.id),
      lastMovement: movement ? {
        type: movement.type, at: movement.createdAt.toISOString(), by: movement.actorName ?? "",
        from: placeName(movement.fromLocationId), to: placeName(movement.toLocationId),
      } : null,
      resolution: resolutionByCode.get(code) ?? null,
    };
  });
  return {
    pieces,
    locations: locations.filter((l) => canAccessLocation(actor, String(l._id)))
      .map((l) => ({ id: String(l._id), code: l.code, name: l.name, type: l.type ?? null })),
  };
}
