import { describe, expect, it } from "vitest";
import { godownSummary, nextGodownAction, outgoingCount, piecesOnTheWay, type GodownHomeData, type GodownTask } from "@/lib/godownHome";

const place = (name: string) => ({ id: name, code: name, name, type: "store" as const });
const task = (ref: string, patch: Partial<GodownTask> = {}): GodownTask => ({
  id: ref, ref, from: place("Godown 1"), to: place("Shop 1"), pieces: 5, received: 0, products: 1,
  held: true, planned: false, issue: null, reason: null, by: "", at: null, ...patch,
});
const home = (patch: Partial<GodownHomeData> = {}): GodownHomeData => ({
  location: { id: "g2", name: "Godown 2", code: "GD2" }, available: 10, incoming: 0,
  arriving: { total: 0, rows: [] }, requests: { total: 0, rows: [] }, direct: { total: 0, rows: [] }, destinations: [], ...patch,
});

describe("godown Home rules", () => {
  it("starts with stock at the door, counting only pieces not yet scanned", () => {
    const arriving = task("TR-1", { pieces: 18, received: 11 });
    const next = nextGodownAction(home({ arriving: { total: 1, rows: [arriving] }, requests: { total: 1, rows: [task("TR-2")] } }));
    expect(next).toMatchObject({ lane: "arriving", text: "Start here: receive TR-1 from Godown 1" });
    expect(piecesOnTheWay(arriving)).toBe(7);
    expect(piecesOnTheWay(task("TR-3", { pieces: null }))).toBe(0);
  });

  it("puts a problem before ordinary requests, and requests before direct transfers", () => {
    const broken = task("TR-9", { issue: "Plan needs fixing" });
    expect(nextGodownAction(home({ requests: { total: 1, rows: [task("TR-2")] }, direct: { total: 1, rows: [broken] } })))
      .toMatchObject({ lane: "direct", text: "Check TR-9 first" });
    expect(nextGodownAction(home({ requests: { total: 1, rows: [task("TR-2")] }, direct: { total: 1, rows: [task("TR-3")] } })))
      .toMatchObject({ lane: "requests", text: "Next: send to Shop 1" });
    expect(nextGodownAction(home({ direct: { total: 1, rows: [task("TR-3")] } }))).toMatchObject({ lane: "direct" });
    expect(nextGodownAction(home())).toBeNull();
  });

  it("writes one plain summary line", () => {
    expect(godownSummary(home({ incoming: 1, requests: { total: 2, rows: [] }, direct: { total: 1, rows: [] } })))
      .toBe("1 piece arriving and 3 transfers to send.");
    expect(godownSummary(home({ incoming: 4 }))).toBe("4 pieces arriving.");
    expect(godownSummary(home())).toBe("All clear at Godown 2. Nothing is waiting for you.");
    expect(outgoingCount(home({ requests: null, direct: { total: 2, rows: [] } }))).toBe(2);
  });
});
