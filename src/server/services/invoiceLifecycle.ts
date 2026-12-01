import mongoose, { Types } from "mongoose";
import { AppError } from "@/lib/api";
import { Invoice, type InvoiceStatus } from "@/models/Invoice";
import { Location } from "@/models/Location";
import type { Actor } from "@/server/actor";
import type { PaidEvent } from "@/server/payments/razorpay";
import { locationFilter, oid } from "@/server/scope";
import { writeAudit } from "./audit";
import { transitionItem } from "./stockLedger";

/** Used for ledger rows written by the payment webhook (no human actor). */
export const WEBHOOK_ACTOR: Actor = {
  id: "000000000000000000000000",
  name: "Razorpay webhook",
  email: "",
  role: { id: "", name: "system", permissions: [], isSystem: false, confidential: false, allLocations: true },
  locationIds: [],
};

export interface InvoiceRow {
  id: string;
  number: string;
  createdAt: string;
  status: InvoiceStatus;
  channel: string;
  store: string;
  customer: string;
  pieces: number;
  grandTotal: number;
  modes: string[];
}

export function invoiceScope(actor: Actor) {
  return { ...locationFilter(actor), ...(actor.role.slug === "salesperson" ? { salespersonId: new Types.ObjectId(actor.id) } : {}) };
}

const INVOICE_PAGE_SIZE = 25;
type InvoiceFilters = { status?: InvoiceStatus; q?: string; page?: string | number };
type ProjectedInvoice = Omit<InvoiceRow, "id" | "createdAt" | "store"> & { _id: Types.ObjectId; createdAt: Date; locationId: Types.ObjectId };

export async function listInvoicePage(actor: Actor, opts: InvoiceFilters = {}) {
  const filter: Record<string, unknown> = invoiceScope(actor);
  if (opts.status) filter.status = opts.status;
  const q = typeof opts.q === "string" ? opts.q.trim() : "";
  if (q) filter.$or = [{ number: q.toUpperCase() }, { "customer.phone": q }];
  const requested = Number(opts.page);
  const page = Number.isSafeInteger(requested) && requested > 0 && requested <= 1_000_000 ? requested : 1;
  const [docs, total, locations] = await Promise.all([
    Invoice.aggregate<ProjectedInvoice>([
      { $match: filter },
      { $sort: { createdAt: -1, _id: -1 } },
      { $skip: (page - 1) * INVOICE_PAGE_SIZE },
      { $limit: INVOICE_PAGE_SIZE },
      { $project: {
        number: 1, createdAt: 1, status: 1, channel: 1, locationId: 1,
        customer: { $switch: { branches: [
          { case: { $ne: [{ $ifNull: ["$customer.name", ""] }, ""] }, then: "$customer.name" },
          { case: { $ne: [{ $ifNull: ["$customer.phone", ""] }, ""] }, then: "$customer.phone" },
        ], default: "Walk-in" } },
        pieces: { $size: { $ifNull: ["$lines", []] } },
        grandTotal: { $ifNull: ["$totals.grandTotal", 0] },
        modes: { $ifNull: ["$payments.mode", []] },
      } },
    ]),
    Invoice.countDocuments(filter),
    Location.find({}, { code: 1 }).lean(),
  ]);
  const locs = new Map(locations.map((l) => [String(l._id), l.code]));
  const rows: InvoiceRow[] = docs.map(({ _id, createdAt, locationId, ...row }) => ({
    ...row, id: String(_id), createdAt: createdAt.toISOString(), store: locs.get(String(locationId)) ?? "?",
  }));
  return { rows, total, page, limit: INVOICE_PAGE_SIZE };
}

export async function listInvoices(actor: Actor, opts: InvoiceFilters = {}): Promise<InvoiceRow[]> {
  return (await listInvoicePage(actor, opts)).rows;
}

export async function getInvoice(actor: Actor, id: string) {
  const doc = await Invoice.findOne({ _id: oid(id, "invoice"), ...invoiceScope(actor) }).lean();
  if (!doc) throw new AppError("Invoice not found", 404);
  return { ...doc, id: String(doc._id) };
}

/** Releases held items. Only open (unpaid) invoices can be cancelled; paid ones need a credit note. */
export async function cancelInvoice(actor: Actor, id: string, reason: string): Promise<void> {
  const inv = await getInvoice(actor, id);
  if (inv.status !== "open") throw new AppError("Only unpaid (open) invoices can be cancelled. Paid invoices need a credit note.", 409);
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const res = await Invoice.updateOne({ _id: inv._id, status: "open" }, { $set: { status: "cancelled", cancelReason: reason.slice(0, 300) } }, { session });
      if (res.matchedCount === 0) throw new AppError("Invoice changed meanwhile", 409);
      for (const line of inv.lines) {
        await transitionItem(actor, { code: line.code!, expect: { status: "reserved" }, set: { status: "available", invoiceId: null }, movement: { type: "release", reference: inv.number, note: reason } }, session);
      }
      await writeAudit(actor, { action: "invoice.cancel", entity: "invoice", entityId: id, reference: inv.number, after: { reason } }, session);
    });
  } finally {
    await session.endSession();
  }
}

/**
 * Called only from the signature-verified Razorpay webhook. Idempotent: a repeated
 * delivery of the same payment id is a no-op. A payment applies only to an open invoice.
 */
export async function applyRazorpayPayment(event: PaidEvent): Promise<"applied" | "duplicate" | "unknown" | "ignored"> {
  const inv = await Invoice.findOne({ "razorpay.linkId": event.linkId }).lean();
  if (!inv) return "unknown";
  if (inv.payments.some((p) => p.reference === event.paymentId)) return "duplicate";
  if (inv.status !== "open") return "ignored";
  if (event.amountPaise < (inv.totals?.grandTotal ?? 0)) throw new AppError("Paid amount is less than the invoice total", 409);
  const session = await mongoose.startSession();
  try {
    return await session.withTransaction(async () => {
      const res = await Invoice.updateOne(
        { _id: inv._id, status: "open", "payments.reference": { $ne: event.paymentId } },
        { $set: { status: "closed" }, $push: { payments: { mode: "razorpay", amount: event.amountPaise, reference: event.paymentId, status: "captured" } } },
        { session },
      );
      if (res.matchedCount === 0) {
        const captured = await Invoice.exists({ _id: inv._id, "payments.reference": event.paymentId }).session(session);
        return captured ? "duplicate" : "ignored";
      }
      for (const line of inv.lines) {
        await transitionItem(WEBHOOK_ACTOR, { code: line.code!, expect: { status: "reserved" }, set: { status: "sold", binId: null }, movement: { type: "sale", reference: inv.number } }, session);
      }
      await writeAudit(WEBHOOK_ACTOR, { action: "invoice.paid", entity: "invoice", entityId: String(inv._id), reference: inv.number, after: { paymentId: event.paymentId } }, session);
      return "applied";
    });
  } finally {
    await session.endSession();
  }
}

export function isObjectId(id: string): boolean {
  return Types.ObjectId.isValid(id);
}
