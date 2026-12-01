import { Types } from "mongoose";
import { startOfIstDay } from "@/lib/analytics/periods";
import type { SalesBill, SalesHomeData } from "@/lib/salesHome";
import { Invoice } from "@/models/Invoice";
import type { Actor } from "@/server/actor";
import { assertLocation } from "@/server/scope";
import { invoiceScope } from "./invoiceLifecycle";
import { myLocations } from "./myLocations";

const TODAY_LIMIT = 50;
const WAITING_LIMIT = 10;
const fields = "number createdAt customer.name lines.code totals.grandTotal payments.mode status";

type Lean = { _id: Types.ObjectId; number: string; createdAt: Date; customer?: { name?: string }; lines: unknown[]; totals: { grandTotal: number }; payments?: { mode: string }[]; status: SalesBill["status"] };

function toBill(doc: Lean): SalesBill {
  return {
    id: String(doc._id), number: doc.number, at: doc.createdAt.toISOString(),
    customer: doc.customer?.name?.trim() || "Walk-in", pieces: doc.lines.length,
    amount: doc.totals.grandTotal, mode: doc.payments?.[0]?.mode ?? "", status: doc.status,
  };
}

/**
 * Read-only Salesperson Home: the actor's own bills today and their bills still
 * waiting for payment. Uses the same scope as the invoice list (a salesperson
 * only ever sees their own bills). No stock totals, cost or margin.
 */
export async function getSalesHome(actor: Actor, locationId?: string, now = new Date()): Promise<SalesHomeData> {
  if (locationId) assertLocation(actor, locationId);
  const scope = { ...invoiceScope(actor), ...(locationId ? { locationId: new Types.ObjectId(locationId) } : {}) };
  const counters = (await myLocations(actor, ["store", "online"]));
  const at = locationId ? counters.find((option) => option.id === locationId) : counters.length === 1 ? counters[0] : undefined;
  const [today, waiting] = await Promise.all([
    Invoice.find({ ...scope, createdAt: { $gte: startOfIstDay(now) }, status: { $ne: "cancelled" } }, fields)
      .sort({ createdAt: -1, _id: -1 }).limit(TODAY_LIMIT).lean<Lean[]>(),
    Invoice.find({ ...scope, status: "open" }, fields).sort({ createdAt: 1, _id: 1 }).limit(WAITING_LIMIT).lean<Lean[]>(),
  ]);
  return {
    generatedAt: now.toISOString(),
    location: at ? { id: at.id, name: at.name } : null,
    today: today.map(toBill),
    waiting: waiting.map(toBill),
  };
}
