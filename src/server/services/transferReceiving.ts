import type { ClientSession, Types } from "mongoose";
import { AppError } from "@/lib/api";
import { Item } from "@/models/Item";
import { Product } from "@/models/Product";
import type { TransferDoc } from "@/models/Transfer";
import { can, canAccessLocation, type Actor } from "@/server/actor";
import type { TransferView } from "./transfers";

export const WEB_RECEIPT_LOCATION = { code: "WEB", type: "online" } as const;
export const RECEIVING_PERMISSIONS = ["transfers.receive", "transfers.receive_web"] as const;

export function isWebReceiptLocation(location: { code?: string; type?: string | null }) {
  return location.code === WEB_RECEIPT_LOCATION.code && location.type === WEB_RECEIPT_LOCATION.type;
}

export function canReceiveTransferAt(actor: Actor, destination: { id: string; code?: string; type?: string | null }) {
  return canAccessLocation(actor, destination.id) && (can(actor, "transfers.receive")
    || (isWebReceiptLocation(destination) && can(actor, "transfers.receive_web")));
}

export function outstandingReceiptCodes(transfer: Pick<TransferView, "items" | "shortCodes">) {
  const shortages = new Set(transfer.shortCodes);
  return transfer.items.filter(({ received, code }) => !received && !shortages.has(code)).map(({ code }) => code);
}

export interface IncomingProduct {
  id: string;
  sku: string;
  name: string;
  photoId: string | null;
  codes: string[];
}

async function shippedItems(transfer: TransferView) {
  return Item.find({ code: { $in: transfer.items.map(({ code }) => code) } }).select("code productId sku").lean();
}

export async function describeIncomingProducts(transfer: TransferView): Promise<IncomingProduct[]> {
  if (!transfer.items.length) return [];
  const items = await shippedItems(transfer);
  const byCode = new Map(items.map((item) => [item.code, item]));
  const products = await Product.find({ _id: { $in: items.map(({ productId }) => productId) } }).select("name photoIds").lean();
  const byId = new Map(products.map((product) => [String(product._id), product]));
  const grouped = new Map<string, IncomingProduct>();
  for (const { code } of transfer.items) {
    const item = byCode.get(code);
    const id = item ? String(item.productId) : code;
    const product = byId.get(id);
    const group = grouped.get(id);
    if (group) group.codes.push(code);
    else grouped.set(id, { id, sku: item?.sku ?? "", name: product?.name ?? "Product details unavailable", photoId: product?.photoIds?.[0] ?? null, codes: [code] });
  }
  return [...grouped.values()];
}

export async function hasIncomingPhoto(transfer: TransferView, photoId: string) {
  if (!transfer.items.length) return false;
  const items = await shippedItems(transfer);
  return Boolean(await Product.exists({ _id: { $in: items.map(({ productId }) => productId) }, photoIds: photoId }));
}

type Shipment = Pick<TransferDoc, "items" | "ref" | "toLocationId"> & { _id: Types.ObjectId };

export async function pendingReceiptCodes(transfer: Shipment, codes: string[], options: { session?: ClientSession; retry?: boolean } = {}) {
  const { session, retry } = options;
  const expected = new Map(transfer.items.map((piece) => [piece.code, piece]));
  const pending = new Set<string>();
  const seen = new Set<string>();
  for (const code of codes) {
    if (seen.has(code)) throw new AppError(`${code} appears twice in this receipt.`, 422);
    seen.add(code);
    if (expected.get(code)?.received) {
      if (retry) continue;
      throw new AppError(`${code} has already been received.`, 409);
    }
    if (code === transfer.ref) throw new AppError(`${code} is the transfer reference. Scan the barcode on the piece.`, 422);
    pending.add(code);
  }
  if (!pending.size) return [];

  const items = await Item.find({ code: { $in: [...pending] } }).select("code status locationId transferId").session(session ?? null).lean();
  const byCode = new Map(items.map((item) => [item.code, item]));
  for (const code of pending) {
    const item = byCode.get(code);
    if (!item) {
      if (await Product.exists({ sku: code }).session(session ?? null)) throw new AppError(`${code} is a product SKU. Scan the barcode on the individual piece.`, 422);
      throw new AppError(`No physical piece found for ${code}. Check the tag and try again.`, 404);
    }
    if (item.transferId && !item.transferId.equals(transfer._id)) throw new AppError(`${code} belongs to another transfer.`, 422);
    if (!expected.get(code)?.itemId.equals(item._id)) throw new AppError(`${code} was not dispatched on this transfer.`, 422);
    if (item.status !== "in_transit" || !item.locationId.equals(transfer.toLocationId) || !item.transferId) {
      throw new AppError(`${code} is no longer awaiting receipt here. Refresh this transfer.`, 409);
    }
  }
  return [...pending];
}
