import { describe, expect, it } from "vitest";
import { buildTimeline, formatStepTime, type TimelineInput } from "@/lib/transferTimeline";

const at = (time: string) => "2026-11-26T" + time + ":00.000Z";
const base: TimelineInput = {
  status: "approved", direct: true, rejected: false,
  from: { name: "Godown 2" }, to: { name: "Shop 1" },
  requestedBy: "Asha", approvedBy: "Asha", dispatchedBy: "", receivedBy: "", cancelledBy: "",
  createdAt: at("07:10"), approvedAt: at("07:10"), dispatchedAt: null, receivedAt: null, cancelledAt: null,
  shortCodes: [],
};
const states = (input: TimelineInput) => buildTimeline(input).steps.map((step) => [step.title, step.state]);

describe("transfer timeline", () => {
  it("starts a direct transfer with three milestones and dispatch as the current step", () => {
    const timeline = buildTimeline(base);
    expect(states(base)).toEqual([["Created", "complete"], ["Dispatched", "current"], ["Received", "pending"]]);
    expect(timeline.steps[0]).toMatchObject({ who: "Asha", at: at("07:10") });
    expect(timeline.steps[1]).toMatchObject({ badge: "Current stage", detail: "Awaiting dispatch from Godown 2", who: "", at: null });
    expect(timeline.steps[2]).toMatchObject({ detail: "Pending", badge: null });
    expect(timeline).toMatchObject({ completed: 1, total: 3 });
  });

  it("makes Received the current stage while in transit, keeping a partial receipt's actor and time", () => {
    const moving = { ...base, status: "in_transit" as const, dispatchedBy: "Ravi", dispatchedAt: at("08:00") };
    expect(buildTimeline(moving).steps[2]).toMatchObject({ state: "current", badge: "Current stage", detail: "Awaiting receipt at Shop 1" });
    const partial = buildTimeline({ ...moving, receivedBy: "Meena", receivedAt: at("09:00") });
    expect(partial.steps[1]).toMatchObject({ state: "complete", who: "Ravi", at: at("08:00") });
    expect(partial.steps[2]).toMatchObject({ state: "current", badge: "In progress", who: "Meena", at: at("09:00") });
    expect(partial).toMatchObject({ completed: 2, total: 3 });
  });

  it("completes every stage once received, and names shortages", () => {
    const done = { ...base, status: "received" as const, dispatchedBy: "Ravi", dispatchedAt: at("08:00"), receivedBy: "Meena", receivedAt: at("09:00") };
    expect(buildTimeline(done).steps.every((step) => step.state === "complete")).toBe(true);
    expect(buildTimeline(done)).toMatchObject({ completed: 3, total: 3 });
    expect(buildTimeline({ ...done, shortCodes: ["TB1-001"] }).steps[2].title).toBe("Received with shortages");
  });

  it("labels stock requests and waits for approval", () => {
    const request = { ...base, direct: false, status: "requested" as const, approvedBy: "", approvedAt: null };
    expect(states(request)).toEqual([["Requested", "complete"], ["Approved", "current"], ["Dispatched", "pending"], ["Received", "pending"]]);
    expect(buildTimeline(request).steps[1]).toMatchObject({ badge: "Current stage", detail: "Awaiting approval at Godown 2" });
    expect(buildTimeline(request)).toMatchObject({ completed: 1, total: 4 });

    const approved = { ...request, status: "approved" as const, approvedBy: "Priya", approvedAt: at("07:30") };
    expect(states(approved)).toEqual([["Requested", "complete"], ["Approved", "complete"], ["Dispatched", "current"], ["Received", "pending"]]);
    expect(buildTimeline(approved).steps[1]).toMatchObject({ who: "Priya", at: at("07:30") });
    expect(buildTimeline(approved)).toMatchObject({ completed: 2, total: 4 });
  });

  it("stops at a cancellation or rejection and marks the rest not reached", () => {
    const cancelled = { ...base, status: "cancelled" as const, cancelledBy: "Owner", cancelledAt: at("10:00") };
    expect(states(cancelled)).toEqual([
      ["Created", "complete"], ["Cancelled", "stopped"], ["Dispatched", "skipped"], ["Received", "skipped"],
    ]);
    expect(buildTimeline(cancelled).steps[1]).toMatchObject({ who: "Owner", at: at("10:00") });
    expect(buildTimeline(cancelled)).toMatchObject({ completed: 1, total: 3 });
    const rejected = { ...cancelled, direct: false, rejected: true, approvedBy: "", approvedAt: null };
    expect(states(rejected).slice(0, 2)).toEqual([["Requested", "complete"], ["Rejected", "stopped"]]);
    expect(buildTimeline(rejected)).toMatchObject({ completed: 1, total: 4 });
  });

  it("formats times in IST", () => {
    expect(formatStepTime(at("07:10"))).toBe("26 Nov 2026 · 12:40 pm");
  });
});
