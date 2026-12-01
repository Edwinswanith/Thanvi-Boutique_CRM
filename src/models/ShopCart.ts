import { Schema, model, models, type InferSchemaType, type Model } from "mongoose";
import { MAX_QTY } from "@/lib/storefront/cart";

const selectionSchema = new Schema({
  slug: { type: String, required: true },
  title: { type: String, required: true },
  qty: { type: Number, required: true, min: 1, max: MAX_QTY },
}, { _id: false });

const shopCartSchema = new Schema({
  _id: { type: String, required: true },
  lines: { type: [selectionSchema], default: [] },
  revision: { type: Number, required: true },
}, { versionKey: false });

export type ShopCartDoc = InferSchemaType<typeof shopCartSchema>;
export const ShopCart: Model<ShopCartDoc> =
  (models.ShopCart as Model<ShopCartDoc>) || model<ShopCartDoc>("ShopCart", shopCartSchema);
