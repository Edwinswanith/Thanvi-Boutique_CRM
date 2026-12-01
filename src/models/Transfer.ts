import mongoose, { Schema, model, models, type InferSchemaType, type Model } from "mongoose";
import { DISCREPANCY_OUTCOMES, RESOLVING_OUTCOMES, SHORTAGE_REASONS } from "@/lib/transferDiscrepancy";
import { TRANSFER_REASONS } from "@/lib/transferReasons";

export const TRANSFER_STATUSES = ["requested", "approved", "in_transit", "received", "cancelled"] as const;
export type TransferStatus = (typeof TRANSFER_STATUSES)[number];

const requestLineSchema = new Schema(
  {
    productId: { type: Schema.Types.ObjectId, ref: "Product", default: null },
    sku: { type: String, default: "" },
    description: { type: String, default: "" },
    qty: { type: Number, required: true, min: 1 },
  },
  { _id: false },
);

const transferItemSchema = new Schema(
  {
    itemId: { type: Schema.Types.ObjectId, ref: "Item", required: true },
    code: { type: String, required: true },
    received: { type: Boolean, default: false },
  },
  { _id: false },
);

/** Latest saved investigation of a discrepancy. Saving notes never changes stock. */
const investigationSchema = new Schema(
  {
    outcome: { type: String, enum: DISCREPANCY_OUTCOMES, required: true },
    note: { type: String, required: true },
    code: { type: String, default: "" },
    by: { type: String, required: true },
    at: { type: Date, required: true },
  },
  { _id: false },
);

/** An authorised stock correction for one missing piece. Append-only; one per barcode. */
const resolutionSchema = new Schema(
  {
    code: { type: String, required: true },
    outcome: { type: String, enum: RESOLVING_OUTCOMES, required: true },
    fromStatus: { type: String, required: true },
    toStatus: { type: String, required: true },
    locationId: { type: Schema.Types.ObjectId, ref: "Location", required: true },
    note: { type: String, required: true },
    by: { type: String, required: true },
    byId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    at: { type: Date, required: true },
  },
  { _id: false },
);

/**
 * The receiving employee's shortage report, written once when receiving closes
 * with missing pieces. Counts and codes come from the server, never the client.
 */
const shortageReportSchema = new Schema(
  {
    reason: { type: String, enum: SHORTAGE_REASONS, required: true },
    note: { type: String, default: "" },
    by: { type: String, required: true },
    byId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    locationId: { type: Schema.Types.ObjectId, ref: "Location", required: true },
    at: { type: Date, required: true },
    codes: { type: [String], default: [] },
    dispatched: { type: Number, required: true },
    received: { type: Number, required: true },
    missing: { type: Number, required: true },
  },
  { _id: false },
);

/**
 * Stock request / transfer. A store raises a request (lines) → the godown
 * approves → dispatches specific pieces (items, now in transit) → the store
 * scans them in. Short = dispatched but not scanned; excess = scanned but not dispatched.
 */
const transferSchema = new Schema(
  {
    ref: { type: String, required: true, unique: true },
    fromLocationId: { type: Schema.Types.ObjectId, ref: "Location", required: true },
    toLocationId: { type: Schema.Types.ObjectId, ref: "Location", required: true },
    status: { type: String, enum: TRANSFER_STATUSES, default: "requested" },
    direct: Boolean,
    /** Explicit method for direct transfers. Older transfers may have only an audit entry. */
    planned: Boolean,
    /** Revision checked when editing a direct transfer plan. */
    planVersion: { type: Number, min: 1 },
    lines: { type: [requestLineSchema], default: [] },
    items: { type: [transferItemSchema], default: [] },
    shortCodes: { type: [String], default: [] },
    excessCodes: { type: [String], default: [] },
    note: { type: String, default: "" },
    /** Structured reason for a direct transfer (absent on requests and older transfers). */
    reason: { type: String, enum: TRANSFER_REASONS },
    /** What "Other" means, when reason is "other". */
    reasonDetail: String,
    requestedBy: { type: String, default: "" },
    approvedBy: { type: String, default: "" },
    dispatchedBy: { type: String, default: "" },
    receivedBy: { type: String, default: "" },
    approvedAt: { type: Date, default: null },
    /** Set when approval reserves physical pieces. Earlier approvals have no reservation. */
    reservedAt: Date,
    dispatchedAt: { type: Date, default: null },
    receivedAt: { type: Date, default: null },
    cancelledBy: String,
    cancelledAt: Date,
    rejected: Boolean,
    differencesReviewedBy: String,
    differencesReviewedAt: Date,
    differencesReviewNote: String,
    investigation: { type: investigationSchema, default: null },
    resolutions: { type: [resolutionSchema], default: [] },
    shortageReport: { type: shortageReportSchema, default: null },
  },
  { timestamps: true },
);

transferSchema.index({ status: 1, toLocationId: 1 });
transferSchema.index({ status: 1, fromLocationId: 1 });

export type TransferDoc = InferSchemaType<typeof transferSchema>;
// A running preview can retain the compiled schema across a code reload.
const cachedTransfer = models.Transfer;
if (cachedTransfer && (!cachedTransfer.schema.path("planned") || !cachedTransfer.schema.path("planVersion") || !cachedTransfer.schema.path("resolutions") || !cachedTransfer.schema.path("shortageReport") || !cachedTransfer.schema.path("reservedAt"))) {
  mongoose.deleteModel("Transfer");
}
export const Transfer: Model<TransferDoc> =
  (models.Transfer as Model<TransferDoc>) || model<TransferDoc>("Transfer", transferSchema);
