import type { Types } from "mongoose";
import { AppError } from "@/lib/api";
import { isBarcodeText, normalizeBarcode } from "@/lib/barcodeScan";
import { Item, type ItemStatus } from "@/models/Item";
import { Location } from "@/models/Location";
import { Product } from "@/models/Product";
import type { Actor } from "@/server/actor";
import { assertLocation } from "@/server/scope";

export interface BillPiece {
  code: string;
  name: string;
  hsn: string;
  mrp: number;
}

export async function scanBillPiece(actor: Actor, rawCode: string, locationId: string): Promise<BillPiece> {
  assertLocation(actor, locationId);
  const code = normalizeBarcode(rawCode);
  if (!isBarcodeText(code)) throw new AppError("Invalid barcode. Check the piece tag and try again.", 422);
  const [piece] = await Item.aggregate<{
    status: ItemStatus; locationId: Types.ObjectId; store?: { type: string; active: boolean };
    product?: Omit<BillPiece, "code">;
  }>([
    { $match: { code } },
    { $project: { locationId: 1, status: 1, productId: 1 } },
    { $lookup: {
      from: Location.collection.name, localField: "locationId", foreignField: "_id", as: "store",
      pipeline: [{ $project: { _id: 0, active: 1, type: 1 } }],
    } },
    { $lookup: {
      from: Product.collection.name, localField: "productId", foreignField: "_id", as: "product",
      pipeline: [{ $project: { _id: 0, name: 1, hsn: 1, mrp: 1 } }],
    } },
    { $set: { store: { $first: "$store" }, product: { $first: "$product" } } },
  ]);
  if (!piece) throw new AppError(`No piece with code ${code}`, 404);
  if (String(piece.locationId) !== locationId) throw new AppError(`${code} is outside the selected store.`, 409);
  if (!piece.store?.active || piece.store.type === "godown") throw new AppError("Billing is only available at active stores and online channels", 422);
  if (piece.status !== "available") throw new AppError(`${code} is ${piece.status.replace("_", " ")} and cannot be billed.`, 409);
  if (!piece.product?.name) throw new AppError(`Product details are unavailable for ${code}.`, 409);
  return { code, ...piece.product };
}
