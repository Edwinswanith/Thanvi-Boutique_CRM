import { describe, expect, it } from "vitest";
import {
  DISCREPANCY_OUTCOMES, describeImpact, discrepancyProgress, isResolvingOutcome, outcomeEffect, receivedStatusLabel, type DiscrepancyFacts,
} from "@/lib/transferDiscrepancy";
import { buildTimeline, type TimelineInput } from "@/lib/transferTimeline";

const facts = (overrides: Partial<DiscrepancyFacts> = {}): DiscrepancyFacts => ({
  status: "received", shortCodes: ["DEMO-15-008"], excessCodes: [], differenceReview: null, resolutions: [], ...overrides,
});

describe("discrepancy progress", () => {
  it("separates receipt completion, review and resolution", () => {
    expect(discrepancyProgress(facts({ shortCodes: [] })).stage).toBe("none");
    expect(discrepancyProgress(facts({ status: "in_transit" })).stage).toBe("none");
    expect(discrepancyProgress(facts())).toMatchObject({ stage: "review_pending", unresolved: ["DEMO-15-008"], resolved: false });
    const reviewed = facts({ differenceReview: { by: "Head", at: "2026-11-26T10:00:00.000Z" } });
    expect(discrepancyProgress(reviewed).stage).toBe("resolution_pending");
    const resolved = { ...reviewed, resolutions: [{ code: "DEMO-15-008", by: "Owner", at: "2026-11-27T10:00:00.000Z" }] };
    expect(discrepancyProgress(resolved)).toMatchObject({ stage: "resolved", resolvedBy: "Owner", resolvedAt: "2026-11-27T10:00:00.000Z" });
  });

  it("resolves unexpected-only differences by review", () => {
    const excess = facts({ shortCodes: [], excessCodes: ["X-1"] });
    expect(discrepancyProgress(excess)).toMatchObject({ stage: "review_pending", unexpected: 1 });
    expect(discrepancyProgress({ ...excess, differenceReview: { by: "Head", at: "2026-11-26T10:00:00.000Z" } })).toMatchObject({ stage: "resolved", resolvedBy: "Head" });
    expect(receivedStatusLabel(excess)).toBe("Received with differences");
  });

  it("labels shortages without changing the internal status", () => {
    expect(receivedStatusLabel(facts())).toBe("Received with shortages");
    expect(receivedStatusLabel(facts({ shortCodes: [] }))).toBeNull();
    expect(receivedStatusLabel(facts({ status: "in_transit" }))).toBeNull();
  });

  it("only final outcomes change stock, and only in-hand pieces need a scan", () => {
    expect(DISCREPANCY_OUTCOMES.filter(isResolvingOutcome)).toEqual(["found_at_source", "arrived_late", "found_elsewhere", "damaged", "lost"]);
    expect(outcomeEffect("investigating")).toBeNull();
    expect(outcomeEffect("other")).toBeNull();
    expect(outcomeEffect("lost")).toMatchObject({ toStatus: "missing", scan: false });
    expect(outcomeEffect("found_at_source")).toMatchObject({ toStatus: "available", place: "source", scan: true });
  });
});

describe("discrepancy timeline", () => {
  const base: TimelineInput = {
    status: "received", direct: true, rejected: false, from: { name: "Godown 2" }, to: { name: "Shop 2" },
    requestedBy: "Staff", approvedBy: "Staff", dispatchedBy: "Staff", receivedBy: "Owner", cancelledBy: "",
    createdAt: "2026-11-25T12:39:44.108Z", approvedAt: "2026-11-25T12:39:44.108Z", dispatchedAt: "2026-11-25T12:39:44.417Z",
    receivedAt: "2026-11-25T12:39:44.727Z", cancelledAt: null, shortCodes: ["DEMO-15-008"],
    items: [{ code: "DEMO-15-007", received: true }, { code: "DEMO-15-008", received: false }],
  };

  it("does not show a shortage as fully completed", () => {
    const timeline = buildTimeline(base);
    expect(timeline).toMatchObject({ completed: 3, total: 5 });
    expect(timeline.steps.find((step) => step.key === "received")).toMatchObject({
      title: "Received with shortages", state: "complete", detail: "1 of 2 received · 1 reported missing",
    });
    expect(timeline.steps.find((step) => step.key === "review")).toMatchObject({ state: "current", badge: "Current stage", detail: "1 piece missing · awaiting manager review" });
  });

  it("keeps a clean receipt to its original stages", () => {
    expect(buildTimeline({ ...base, shortCodes: [], items: [{ code: "A", received: true }] })).toMatchObject({ completed: 3, total: 3 });
    expect(buildTimeline({ ...base, shortCodes: [] }).steps.map((step) => step.key)).toEqual(["created", "dispatched", "received"]);
  });
});

describe("inventory impact preview", () => {
  const piece = { statusText: "In transit", locationName: "Shop 2", heldByTransfer: true };
  const godown = { id: "g", name: "Godown 2" };
  it("explains current and proposed states in business terms", () => {
    expect(describeImpact("found_at_source", piece, godown, "Shop 2")).toEqual({
      current: "In transit · recorded at Shop 2 (not counted in any location's stock)",
      proposed: "In stock (available) at Godown 2", stock: "+1 sellable piece at Godown 2.",
    });
    expect(describeImpact("investigating", piece, undefined, "Shop 2")?.proposed).toBe("No change");
    expect(describeImpact("lost", piece, { name: "Shop 2" }, "Shop 2")?.stock).toContain("No location gains stock");
    expect(describeImpact("damaged", piece, { name: "Shop 2" }, "Shop 2")?.stock).toContain("not available to sell");
  });
});
