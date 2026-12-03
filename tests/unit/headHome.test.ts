import { describe, expect, it } from "vitest";
import {
  decisionWeight, headSummary, isLate, oldestDecision, packColumns, pctChange, problemsAt, waitingLabel,
  type HeadDecision, type HeadHomeData, type HeadPlace, type HeadTransferAlert,
} from "@/lib/headHome";

const NOW = Date.parse("2026-12-01T06:00:00Z");
const daysAgo = (days: number) => new Date(NOW - days * 86_400_000).toISOString();
const place = (id: string): HeadPlace => ({ id, code: id, name: id, type: "store" });
const decision = (id: string, kind: HeadDecision["kind"], age: number, patch: Partial<HeadDecision> = {}): HeadDecision => ({
  id, ref: id, kind, from: place("GD2"), to: place("SH1"), at: null, since: daysAgo(age), amount: 1, products: 1,
  available: null, detail: "", canAct: true, ...patch,
});
const alert = (id: string, from: string, to: string, age: number): HeadTransferAlert => ({
  id, ref: id, from: place(from), to: place(to), pieces: 3, since: daysAgo(age),
});
const home = (patch: Partial<HeadHomeData> = {}): HeadHomeData => ({
  generatedAt: new Date(NOW).toISOString(), focus: null, locations: [], onTheRoad: [], notSent: [],
  requests: { total: 0, rows: [] }, missing: { total: 0, rows: [] }, counts: { total: 0, rows: [] }, bills: null, receiving: null, webReceivingUnassigned: false,
  sales: null, orders: null, ...patch,
});

describe("Manager Head Home rules", () => {
  it("labels actual waiting time and flags 2 days or more", () => {
    const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
    expect(waitingLabel(minutesAgo(-0.5), NOW)).toBe("Just now");
    expect(waitingLabel(minutesAgo(0.9), NOW)).toBe("Just now");
    expect(waitingLabel(minutesAgo(1), NOW)).toBe("1 min waiting");
    expect(waitingLabel(minutesAgo(59.9), NOW)).toBe("59 min waiting");
    expect(waitingLabel(minutesAgo(60), NOW)).toBe("1 h waiting");
    expect(waitingLabel(minutesAgo(65), NOW)).toBe("1 h 5 min waiting");
    expect(waitingLabel(daysAgo(1.5), NOW)).toBe("1 day waiting");
    expect(waitingLabel(daysAgo(4), NOW)).toBe("4 days waiting");
    expect(isLate(daysAgo(1.9), NOW)).toBe(false);
    expect(isLate(daysAgo(2), NOW)).toBe(true);
  });

  it("starts with the oldest decision across queues, ignoring transfers it can only watch", () => {
    const data = home({
      requests: { total: 1, rows: [decision("TR-1", "request", 1)] },
      missing: { total: 1, rows: [decision("TR-2", "missing", 4)] },
      receiving: { total: 1, rows: [decision("TR-3", "receive", 9, { canAct: false })] },
    });
    expect(oldestDecision(data)).toMatchObject({ queue: "missing", decision: { ref: "TR-2" } });
    expect(oldestDecision(home())).toBeNull();
  });

  it("writes the summary line from the totals", () => {
    const data = home({
      requests: { total: 2, rows: [decision("TR-1", "request", 1), decision("TR-4", "request", 0.2)] },
      missing: { total: 3, rows: [decision("TR-2", "missing", 4)] },
      counts: { total: 1, rows: [decision("SC-1", "count", 1)] },
    });
    expect(headSummary(data, NOW)).toEqual({
      lead: "6 decisions waiting:",
      rest: "2 requests, 3 missing-piece reviews, 1 stock count. Oldest has waited 4 days.",
    });
    expect(headSummary(home(), NOW)).toEqual({ lead: "Nothing needs your decision.", rest: "All locations are on track." });
  });

  it("counts only problems at a place: late arrivals, stock it has not sent, its own counts", () => {
    const data = home({
      onTheRoad: [alert("TR-5", "GD2", "SH1", 3), alert("TR-6", "GD1", "GD2", 0.5)],
      notSent: [alert("TR-7", "GD2", "SH4", 3)],
      counts: { total: 1, rows: [decision("SC-1", "count", 1, { at: place("GD1"), from: null, to: null })] },
      requests: { total: 1, rows: [decision("TR-8", "request", 5)] },
    });
    expect(problemsAt(data, "SH1", NOW)).toBe(1);
    expect(problemsAt(data, "GD2", NOW)).toBe(1);
    expect(problemsAt(data, "GD1", NOW)).toBe(1);
    expect(problemsAt(data, "SH4", NOW)).toBe(0);
  });

  it("compares sales only when there is something to compare with", () => {
    expect(pctChange(44_550, 51_200)).toBe(-13);
    expect(pctChange(100, 0)).toBeNull();
  });
});

describe("packColumns", () => {
  it("puts each card in the shorter column, keeping priority order", () => {
    const cards = [{ id: "missing", weight: decisionWeight(3) }, { id: "bills", weight: decisionWeight(2) }, { id: "counts", weight: decisionWeight(1) }];
    const [left, right] = packColumns(cards);
    expect(left.map((card) => card.id)).toEqual(["missing"]);
    expect(right.map((card) => card.id)).toEqual(["bills", "counts"]);
    expect(packColumns([{ id: "a", weight: 1 }])).toEqual([[{ id: "a", weight: 1 }], []]);
  });

  it("lets later panels fill the shorter column", () => {
    const [left, right] = packColumns([{ id: "missing", weight: 4.5 }, { id: "counts", weight: 2.5 }, { id: "sales", weight: 4.1 }, { id: "orders", weight: 2 }]);
    expect(left.map((card) => card.id)).toEqual(["missing", "orders"]);
    expect(right.map((card) => card.id)).toEqual(["counts", "sales"]);
  });
});
