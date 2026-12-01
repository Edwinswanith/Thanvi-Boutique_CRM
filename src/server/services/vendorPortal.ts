import { Types } from "mongoose";
import { AppError } from "@/lib/api";
import type { BillStatus, VendorPaymentMode } from "@/lib/payables";
import { Item } from "@/models/Item";
import { Location } from "@/models/Location";
import { Product } from "@/models/Product";
import { StockMovement } from "@/models/StockMovement";
import { Vendor } from "@/models/Vendor";
import { VendorBill, type VendorBillDoc } from "@/models/VendorBill";
import { VendorPayment } from "@/models/VendorPayment";
import type { Actor } from "@/server/actor";
import { oid } from "@/server/scope";

export const VENDOR_PAGE_SIZE = 20;
const date = (value?: Date | null) => value?.toISOString() ?? null;

async function ownSupplier(actor: Actor) {
  if (actor.role.slug !== "vendor" || actor.role.isSystem) throw new AppError("Vendor access is required", 403);
  if (!actor.vendorId || !Types.ObjectId.isValid(actor.vendorId)) return null;
  return Vendor.findOne({ _id: actor.vendorId, active: true }, "name code contactName phone email gstin address").lean();
}

export async function getVendorProfile(actor: Actor) {
  const supplier = await ownSupplier(actor);
  if (!supplier) return null;
  const { name, code, contactName, phone, email, gstin, address } = supplier;
  return { name, code, contactName, phone, email, gstin, address, account: { name: actor.name, email: actor.email } };
}

export interface VendorDelivery {
  receiptRef: string;
  receivedAt: string;
  location: string;
  product: string;
  sku: string;
  quantity: number;
}

/** The first stock receipt establishes a delivery even when its pieces have since moved or sold. */
async function receiptPage(vendorId: Types.ObjectId, page: number, limit: number) {
  type Receipt = {
    _id: { receiptRef: string; productId: Types.ObjectId; sku: string };
    receivedAt: Date; quantity: number;
    product: { name: string }[];
    location: { name: string }[];
  };
  const [result] = await Item.aggregate<{
    rows: Receipt[];
    totals: { deliveries: number; pieces: number; lines: number }[];
  }>([
    { $match: { vendorId, receiptRef: { $gt: "" } } },
    { $lookup: {
      from: StockMovement.collection.name, localField: "_id", foreignField: "itemId", as: "receipt",
      pipeline: [{ $match: { type: "receive" } }, { $sort: { createdAt: 1, _id: 1 } }, { $limit: 1 }],
    } },
    { $unwind: "$receipt" },
    { $match: { $expr: { $eq: ["$receipt.reference", "$receiptRef"] } } },
    { $group: {
      _id: { receiptRef: "$receiptRef", productId: "$productId", sku: "$sku" },
      quantity: { $sum: 1 }, receivedAt: { $min: "$receipt.createdAt" }, locationId: { $first: "$receipt.toLocationId" },
    } },
    { $facet: {
      rows: [
        { $sort: { receivedAt: -1, "_id.receiptRef": -1, "_id.sku": 1 } },
        { $skip: (page - 1) * limit }, { $limit: limit },
        { $lookup: {
          from: Product.collection.name, localField: "_id.productId", foreignField: "_id", as: "product",
          pipeline: [{ $project: { name: 1 } }],
        } },
        { $lookup: {
          from: Location.collection.name, localField: "locationId", foreignField: "_id", as: "location",
          pipeline: [{ $project: { name: 1 } }],
        } },
      ],
      totals: [
        { $group: { _id: "$_id.receiptRef", pieces: { $sum: "$quantity" }, lines: { $sum: 1 } } },
        { $group: { _id: null, deliveries: { $sum: 1 }, pieces: { $sum: "$pieces" }, lines: { $sum: "$lines" } } },
      ],
    } },
  ]);
  const rows: VendorDelivery[] = result.rows.map((receipt) => ({
    receiptRef: receipt._id.receiptRef,
    sku: receipt._id.sku,
    receivedAt: receipt.receivedAt.toISOString(),
    product: receipt.product[0]?.name ?? receipt._id.sku,
    location: receipt.location[0]?.name ?? "Location unavailable",
    quantity: receipt.quantity,
  }));
  return { rows, totals: result.totals[0] ?? { deliveries: 0, pieces: 0, lines: 0 } };
}

export async function getVendorDeliveries(actor: Actor, page: number) {
  const supplier = await ownSupplier(actor);
  return supplier ? receiptPage(supplier._id, page, VENDOR_PAGE_SIZE) : null;
}

async function invoiceTotals(vendorId: Types.ObjectId) {
  type Totals = { billed: number; paid: number; outstanding: number; overdue: number; drafts: number; samples: number };
  const recorded = { $ne: ["$status", "draft"] };
  const balance = { $max: [0, { $subtract: ["$amount", { $ifNull: ["$paidAmount", 0] }] }] };
  const [totals] = await VendorBill.aggregate<Totals>([
    { $match: { vendorId } },
    { $group: {
      _id: null,
      billed: { $sum: { $cond: [recorded, "$amount", 0] } },
      paid: { $sum: { $cond: [recorded, "$paidAmount", 0] } },
      outstanding: { $sum: { $cond: [recorded, balance, 0] } },
      drafts: { $sum: { $cond: [recorded, 0, 1] } },
      overdue: { $sum: { $cond: [{ $and: [recorded, { $gt: [balance, 0] }, { $lt: ["$dueDate", new Date()] }] }, 1, 0] } },
      samples: { $sum: { $cond: ["$demo", 1, 0] } },
    } },
  ]);
  return totals ?? { billed: 0, paid: 0, outstanding: 0, overdue: 0, drafts: 0, samples: 0 };
}

/** Where a delivery's bill stands, for the Home tracker: received → billed → paid. */
export type DeliveryBillStage = "none" | "draft" | "unpaid" | "partial" | "paid";

const HOME_OPEN_BILLS = 20;

export async function getVendorDashboard(actor: Actor) {
  const supplier = await ownSupplier(actor);
  if (!supplier) return null;
  const vendorId = supplier._id;
  const [deliveries, invoices, open, last] = await Promise.all([
    receiptPage(vendorId, 1, 4),
    invoiceTotals(vendorId),
    VendorBill.find({ vendorId, status: { $in: ["draft", "unpaid", "partial"] } }, invoiceFields)
      .sort({ dueDate: 1, _id: 1 }).limit(HOME_OPEN_BILLS).lean(),
    VendorPayment.findOne({ vendorId }, "amount mode reference paidAt").sort({ paidAt: -1, _id: -1 }).lean(),
  ]);
  const bills = await VendorBill.find({ vendorId, receiptRef: { $in: deliveries.rows.map((row) => row.receiptRef) } }, "receiptRef sku status").lean();
  const stage = new Map(bills.map((bill) => [bill.receiptRef + "|" + bill.sku, bill.status as DeliveryBillStage]));
  return {
    supplierName: supplier.name,
    supplierCode: supplier.code,
    generatedAt: new Date().toISOString(),
    deliveries: { ...deliveries, rows: deliveries.rows.map((row) => ({ ...row, bill: stage.get(row.receiptRef + "|" + row.sku) ?? ("none" as DeliveryBillStage) })) },
    invoices,
    openBills: open.map((bill) => invoiceView(bill)),
    lastPayment: last ? { amount: last.amount, mode: last.mode, reference: last.reference ?? "", paidAt: last.paidAt.toISOString() } : null,
  };
}

export type VendorDashboard = NonNullable<Awaited<ReturnType<typeof getVendorDashboard>>>;

export interface VendorInvoice {
  id: string;
  reference: string;
  receiptRef: string;
  billDate: string;
  dueDate: string;
  amount: number | null;
  paid: number;
  outstanding: number | null;
  status: BillStatus;
  overdue: boolean;
  sample: boolean;
  lastPaymentAt: string | null;
}

export interface SupplierPayment {
  id: string;
  amount: number;
  mode: VendorPaymentMode;
  reference: string;
  paidAt: string;
}

const invoiceFields = "number vendorInvoiceNo receiptRef billDate dueDate amount paidAmount status demo";

function invoiceView(bill: VendorBillDoc & { _id: Types.ObjectId }, lastPaymentAt?: Date): VendorInvoice {
  const paid = bill.paidAmount ?? 0;
  const amount = bill.status === "draft" ? null : bill.amount;
  const outstanding = amount === null ? null : Math.max(0, amount - paid);
  return {
    id: String(bill._id), reference: bill.vendorInvoiceNo || bill.number, receiptRef: bill.receiptRef ?? "",
    billDate: bill.billDate.toISOString(), dueDate: bill.dueDate.toISOString(), amount, paid, outstanding,
    status: bill.status, overdue: (outstanding ?? 0) > 0 && bill.dueDate.getTime() < Date.now(),
    sample: Boolean(bill.demo), lastPaymentAt: date(lastPaymentAt),
  };
}

export async function getVendorInvoices(actor: Actor, page: number) {
  const supplier = await ownSupplier(actor);
  if (!supplier) return null;
  const filter = { vendorId: supplier._id };
  const [bills, total, totals] = await Promise.all([
    VendorBill.find(filter, invoiceFields).sort({ billDate: -1, _id: -1 })
      .skip((page - 1) * VENDOR_PAGE_SIZE).limit(VENDOR_PAGE_SIZE).lean(),
    VendorBill.countDocuments(filter),
    invoiceTotals(supplier._id),
  ]);
  const dates = await VendorPayment.aggregate<{ _id: Types.ObjectId; paidAt: Date }>([
    { $match: { ...filter, billId: { $in: bills.map((bill) => bill._id) } } },
    { $group: { _id: "$billId", paidAt: { $max: "$paidAt" } } },
  ]);
  const lastPayment = new Map(dates.map((entry) => [String(entry._id), entry.paidAt]));
  return { rows: bills.map((bill) => invoiceView(bill, lastPayment.get(String(bill._id)))), total, totals };
}

export async function getVendorInvoice(actor: Actor, id: string) {
  const supplier = await ownSupplier(actor);
  if (!supplier) return null;
  const bill = await VendorBill.findOne({ _id: oid(id, "invoice"), vendorId: supplier._id }, invoiceFields).lean();
  if (!bill) throw new AppError("Invoice not found", 404);
  const records = await VendorPayment.find({ billId: bill._id, vendorId: supplier._id }, "amount mode reference paidAt")
    .sort({ paidAt: -1, _id: -1 }).lean();
  const payments: SupplierPayment[] = records.map((payment) => ({
    id: String(payment._id), amount: payment.amount, mode: payment.mode,
    reference: payment.reference ?? "", paidAt: payment.paidAt.toISOString(),
  }));
  return { invoice: invoiceView(bill, records[0]?.paidAt), payments };
}
