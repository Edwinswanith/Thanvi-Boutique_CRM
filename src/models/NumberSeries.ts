import { Schema, model, models, type InferSchemaType, type Model } from "mongoose";
import { NUMBERING_METHODS, NUMBERING_SEPARATORS, PIECE_ORDERS } from "@/lib/skuNumbering";

const pieceDefaults = new Schema({
  order: { type: String, enum: PIECE_ORDERS, required: true },
  separator: { type: String, enum: NUMBERING_SEPARATORS, required: true },
  digits: { type: Number, required: true },
  start: { type: Number, required: true },
}, { _id: false });

const inventoryNumbering = new Schema({
  skuSeparator: { type: String, enum: ["", ...NUMBERING_SEPARATORS], default: "" },
  piece: { type: pieceDefaults, required: true },
  defaultMethod: { type: String, enum: NUMBERING_METHODS, required: true },
  allowCustomSku: { type: Boolean, required: true },
  allowManual: { type: Boolean, required: true },
}, { _id: false });

const numberSeriesSchema = new Schema(
  {
    key: { type: String, required: true, unique: true, trim: true },
    label: { type: String, required: true, trim: true },
    prefix: { type: String, default: "", uppercase: true, trim: true },
    /** The next number that will be issued. */
    next: { type: Number, required: true, min: 0 },
    padding: { type: Number, default: 4, min: 1, max: 10 },
    inventoryNumbering: { type: inventoryNumbering, default: undefined },
  },
  { timestamps: true },
);

export type NumberSeriesDoc = InferSchemaType<typeof numberSeriesSchema>;
export const NumberSeries: Model<NumberSeriesDoc> =
  (models.NumberSeries as Model<NumberSeriesDoc>) || model<NumberSeriesDoc>("NumberSeries", numberSeriesSchema);
