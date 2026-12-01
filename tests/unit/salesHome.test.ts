import { describe, expect, it } from "vitest";
import { hoursWaiting, isSold, salesSummary, todayTotals, type SalesBill, type SalesHomeData } from "@/lib/salesHome";

const NOW = Date.parse("2026-12-01T10:00:00Z");
const bill = (id: string, patch: Partial<SalesBill> = {}): SalesBill => ({
  id, number: id, at: new Date(NOW - 3_600_000).toISOString(), customer: "Walk-in", pieces: 1, amount: 100_000, mode: "cash", status: "closed", ...patch,
});
const home = (patch: Partial<SalesHomeData> = {}): SalesHomeData => ({ generatedAt: new Date(NOW).toISOString(), location: null, today: [], waiting: [], ...patch });
const money = (paise: number) => "₹" + paise / 100;

describe("Salesperson Home rules", () => {
  it("counts only closed and paid bills as sales", () => {
    const data = home({ today: [bill("A", { pieces: 2, amount: 250_000 }), bill("B", { status: "open" }), bill("C", { status: "paid" })] });
    expect(isSold(bill("X", { status: "open" }))).toBe(false);
    expect(todayTotals(data)).toEqual({ bills: 3, sold: 2, pieces: 3, amount: 350_000 });
  });

  it("writes the summary line, including bills still waiting for payment", () => {
    expect(salesSummary(home({ today: [bill("A")], waiting: [bill("B", { status: "open" })] }), money))
      .toEqual({ lead: "1 bill today", rest: "· ₹1000 sold · 1 bill waiting for payment." });
    expect(salesSummary(home({ waiting: [bill("B", { status: "open" })] }), money))
      .toEqual({ lead: "No bills yet today.", rest: "Press New bill when your first customer is ready. 1 earlier bill still waiting for payment." });
  });

  it("measures how long a payment link has waited in whole hours", () => {
    expect(hoursWaiting(bill("A", { at: new Date(NOW - 90 * 60_000).toISOString() }), NOW)).toBe(1);
  });
});
