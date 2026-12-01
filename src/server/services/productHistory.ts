import type { Types } from "mongoose";
import { z } from "zod";
import { REPRINTABLE_STATUSES } from "@/lib/pieceLabels";
import { Item } from "@/models/Item";
import { Location } from "@/models/Location";
import { StockMovement } from "@/models/StockMovement";
import { Transfer } from "@/models/Transfer";
import { Vendor } from "@/models/Vendor";
import { canAccessLocation, type Actor } from "@/server/actor";
import { locationFilter } from "@/server/scope";
import { canPrintLabels, visibleProduct } from "./productInventory";

/** Goods receipts and stock movements for one SKU, read from the append-only stock ledger. */

export interface ProductReceipt {
  receiptRef: string;
  vendor: string;
  quantity: number;
  location: string;
  receivedAt: string;
  receivedBy: string;
  /** Pieces from this receipt that are still at the actor's locations and can be relabelled. */
  reprintable: number;
}

/** Every receipt of this SKU at a location the actor can access, newest first. Restocks are separate receipts. */
export async function listProductReceipts(actor: Actor, productId: string): Promise<ProductReceipt[]> {
  const product = await visibleProduct(actor, productId);
  const groups = await Item.aggregate<{ _id: string; vendorId: Types.ObjectId }>([
    { $match: { productId: product._id, receiptRef: { $nin: ["", null] } } },
    { $group: { _id: "$receiptRef", vendorId: { $first: "$vendorId" } } },
  ]);
  const refs = groups.map(({ _id }) => _id);
  if (!refs.length) return [];
  const [rows, printable] = await Promise.all([
    StockMovement.find({ reference: { $in: refs }, type: "receive" }).select("reference toLocationId actorName createdAt").lean(),
    canPrintLabels(actor) ? Item.aggregate<{ _id: string; n: number }>([
      { $match: { productId: product._id, receiptRef: { $in: refs }, status: { $in: [...REPRINTABLE_STATUSES] }, ...locationFilter(actor) } },
      { $group: { _id: "$receiptRef", n: { $sum: 1 } } },
    ]) : [],
  ]);
  const byRef = new Map<string, typeof rows>();
  for (const row of rows) byRef.set(row.reference, [...(byRef.get(row.reference) ?? []), row]);
  const visible = groups.filter(({ _id }) => {
    const first = byRef.get(_id)?.[0];
    return first?.toLocationId && canAccessLocation(actor, String(first.toLocationId));
  });
  const [vendors, locations] = await Promise.all([
    Vendor.find({ _id: { $in: visible.map(({ vendorId }) => vendorId) } }, { name: 1 }).lean(),
    Location.find({ _id: { $in: visible.map(({ _id }) => byRef.get(_id)![0].toLocationId) } }, { name: 1 }).lean(),
  ]);
  const name = (list: { _id: unknown; name: string }[], id: unknown) => list.find((x) => String(x._id) === String(id))?.name ?? "";
  const printableBy = new Map(printable.map(({ _id, n }) => [_id, n]));
  return visible.map(({ _id: ref, vendorId }) => {
    const ledger = byRef.get(ref)!;
    const first = ledger.reduce((a, b) => (a.createdAt <= b.createdAt ? a : b));
    return {
      receiptRef: ref, vendor: name(vendors, vendorId) || "Vendor unavailable", quantity: ledger.length,
      location: name(locations, first.toLocationId), receivedAt: first.createdAt.toISOString(), receivedBy: first.actorName ?? "",
      reprintable: printableBy.get(ref) ?? 0,
    };
  }).sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
}

export const MOVEMENTS_PER_PAGE = 20;

export interface ProductMovement {
  at: string;
  type: string;
  label: string;
  quantity: number;
  from: string;
  to: string;
  fromStatus: string;
  toStatus: string;
  reference: string;
  /** Link target for the reference, when it is a receipt or transfer. */
  href: string | null;
  actor: string;
  codes: string[];
}

const LABELS: Record<string, string> = {
  receive: "Vendor receiving", dispatch: "Transfer dispatched", transfer_receive: "Received at destination",
  sale: "Sold", reserve: "Put on hold", release: "Hold released", move_bin: "Moved to another bin",
};

function describe(type: string, toStatus: string, transferRef: boolean) {
  // Discrepancy resolutions are adjustments referenced to the transfer; stock counts use their own reference.
  if (type === "adjustment") return transferRef ? "Discrepancy resolution" : "Stock adjustment";
  if (type === "status_change") return toStatus === "returned" ? "Return" : "Status changed";
  return LABELS[type] ?? type.replace("_", " ");
}

interface MovementGroup {
  _id: { type: string; reference: string; from: Types.ObjectId | null; to: Types.ObjectId | null; fromStatus: string; toStatus: string; actor: string; minute: string };
  at: Date;
  n: number;
  codes: string[];
}

/** Stock movements for this SKU touching the actor's locations, grouped per operation (one row per receipt, dispatch, sale…). */
export async function listProductMovements(actor: Actor, productId: string, rawPage: unknown) {
  const product = await visibleProduct(actor, productId);
  const page = z.coerce.number().int().min(1).max(10_000).catch(1).parse(rawPage ?? 1);
  const codes = await Item.distinct("code", { productId: product._id });
  const scope = actor.role.allLocations ? {} : { $or: [locationFilter(actor, "fromLocationId"), locationFilter(actor, "toLocationId")] };
  const [result] = await StockMovement.aggregate<{ rows: MovementGroup[]; total: { n: number }[] }>([
    { $match: { code: { $in: codes }, ...scope } },
    { $group: {
      _id: {
        type: "$type", reference: "$reference", from: "$fromLocationId", to: "$toLocationId", fromStatus: "$fromStatus", toStatus: "$toStatus",
        actor: "$actorName", minute: { $dateToString: { format: "%Y-%m-%dT%H:%M", date: "$createdAt" } },
      },
      at: { $max: "$createdAt" }, n: { $sum: 1 }, codes: { $push: "$code" },
    } },
    { $sort: { at: -1 } },
    { $facet: { rows: [{ $skip: (page - 1) * MOVEMENTS_PER_PAGE }, { $limit: MOVEMENTS_PER_PAGE }], total: [{ $count: "n" }] } },
  ]);
  const rows = result?.rows ?? [];
  const refs = [...new Set(rows.map(({ _id }) => _id.reference).filter(Boolean))];
  const [locations, transfers] = await Promise.all([
    Location.find({ _id: { $in: rows.flatMap(({ _id }) => [_id.from, _id.to]).filter(Boolean) } }, { name: 1 }).lean(),
    Transfer.find({ ref: { $in: refs } }, { ref: 1 }).lean(),
  ]);
  const place = (id: unknown) => (id ? locations.find((l) => String(l._id) === String(id))?.name ?? "" : "");
  const transferId = new Map(transfers.map((t) => [t.ref, String(t._id)]));
  const total = result?.total[0]?.n ?? 0;
  return {
    page,
    pages: Math.max(1, Math.ceil(total / MOVEMENTS_PER_PAGE)),
    total,
    rows: rows.map(({ _id, at, n, codes: moved }): ProductMovement => ({
      at: at.toISOString(), type: _id.type, label: describe(_id.type, _id.toStatus, transferId.has(_id.reference)),
      quantity: n, from: place(_id.from), to: place(_id.to), fromStatus: _id.fromStatus ?? "", toStatus: _id.toStatus ?? "",
      reference: _id.reference ?? "", actor: _id.actor ?? "",
      href: transferId.has(_id.reference) ? `/admin/transfers/${transferId.get(_id.reference)}`
        : _id.type === "receive" && _id.reference ? `/admin/inventory/receipts/${encodeURIComponent(_id.reference)}` : null,
      codes: [...moved].sort(),
    })),
  };
}
