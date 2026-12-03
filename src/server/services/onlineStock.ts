import type { ClientSession, Types } from "mongoose";
import { ONLINE_STOCK_CODE } from "@/lib/onlineOrders";
import { Item } from "@/models/Item";
import { Location } from "@/models/Location";

export function activeShopChannel() {
  return Location.findOne({ code: "WEB", type: "online", active: true }).select("gstin address city").lean();
}

/** Online and shop distribution share the physical pieces received into Godown 2. */
export function onlineStockLocation(session?: ClientSession) {
  return Location.findOne({ code: ONLINE_STOCK_CODE, type: "godown", active: true })
    .select("name code type").session(session ?? null).lean();
}

export const availableOnlineStock = (locationId: Types.ObjectId) => ({ locationId, status: "available" as const });

export async function onlineAvailableCounts(locationId: Types.ObjectId, productIds: Types.ObjectId[]) {
  const stock = await Item.aggregate<{ _id: Types.ObjectId; quantity: number }>([
    { $match: { ...availableOnlineStock(locationId), productId: { $in: productIds } } },
    { $group: { _id: "$productId", quantity: { $sum: 1 } } },
  ]);
  return new Map(stock.map((row) => [String(row._id), row.quantity]));
}
