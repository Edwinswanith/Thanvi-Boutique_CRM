import { describe, expect, it } from "vitest";
import { currentStep, salesChange, shopStart, shopSummary, type ShopCounter, type ShopHomeData } from "@/lib/shopHome";

const shop = { id: "SH1", code: "SH1", name: "Shop 1", type: "store" as const };
const counter = (patch: Partial<ShopCounter> = {}): ShopCounter => ({
  today: 0, yesterday: 0, bills: 0, staff: [], waiting: { total: 0, rows: [] }, includesSample: false, ...patch,
});
const home = (patch: Partial<ShopHomeData> = {}): ShopHomeData => ({
  generatedAt: "2026-12-01T06:00:00.000Z", location: shop, source: null, available: 18, arriving: 0,
  incoming: { total: 0, rows: [] }, requests: { total: 0, rows: [] }, counter: counter(), counts: { total: 0, rows: [] }, ...patch,
});
const rupees = (paise: number) => "₹" + paise / 100;

describe("Shop Manager Home rules", () => {
  it("starts with stock at the door, then counts, otherwise nothing", () => {
    expect(shopStart(home({ incoming: { total: 1, rows: [] }, counts: { total: 2, rows: [] } }))).toBe("receive");
    expect(shopStart(home({ counts: { total: 2, rows: [] } }))).toBe("counts");
    expect(shopStart(home({ incoming: null, counts: null }))).toBeNull();
  });

  it("tracks the step each request is waiting on", () => {
    expect(currentStep("requested")).toBe(1);
    expect(currentStep("approved")).toBe(2);
    expect(currentStep("in_transit")).toBe(3);
  });

  it("compares today with yesterday only when yesterday had sales", () => {
    expect(salesChange(counter({ today: 2240, yesterday: 1985 }))).toBe(13);
    expect(salesChange(counter({ today: 500, yesterday: 1000 }))).toBe(-50);
    expect(salesChange(counter({ today: 500 }))).toBeNull();
  });

  it("leads the summary with what is arriving", () => {
    expect(shopSummary(home({ arriving: 9, requests: { total: 3, rows: [] }, counter: counter({ today: 2_240_000 }) }), rupees))
      .toEqual({ lead: "9 pieces arriving", rest: "· 3 requests in progress · ₹22400 sold today." });
    expect(shopSummary(home({ counter: counter({ today: 100 }) }), rupees)).toEqual({ lead: "₹1 sold today", rest: "." });
    expect(shopSummary(home({ counter: null }), rupees)).toEqual({ lead: "All quiet.", rest: "" });
  });
});
