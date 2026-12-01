import { describe, expect, it } from "vitest";
import { setupChecks, setupSummary, type SetupHomeData, type SetupLocation } from "@/lib/setupHome";

const loc = (name: string, type: SetupLocation["type"], patch: Partial<SetupLocation> = {}): SetupLocation => ({
  id: name, code: name, name, type, active: true, receivesVendorStock: false, hasGstin: true, staff: 1, ...patch,
});
const home = (patch: Partial<SetupHomeData> = {}): SetupHomeData => ({
  locations: [loc("Godown 1", "godown", { receivesVendorStock: true }), loc("Shop 1", "store")],
  people: { byRole: [], active: 3, switchedOff: 0, noLocation: 0, neverSignedIn: 0, webReceiver: true },
  numbers: [], ...patch,
});
const state = (data: SetupHomeData, key: string) => setupChecks(data).find((check) => check.key === key)?.state;

describe("setup checks", () => {
  it("passes a complete setup", () => {
    const checks = setupChecks(home());
    expect(checks.every((check) => check.state === "ok")).toBe(true);
    expect(setupSummary(checks)).toEqual({ lead: "Setup is complete.", rest: "Nothing needs fixing." });
  });

  it("blocks on a missing receiving godown or an unstaffed shop, and ignores switched-off shops", () => {
    const data = home({ locations: [loc("Godown 1", "godown"), loc("Shop 1", "store", { staff: 0 }), loc("Shop 9", "store", { staff: 0, active: false })] });
    expect(state(data, "receiver")).toBe("blocking");
    expect(setupChecks(data).find((check) => check.key === "staffed")).toMatchObject({ state: "blocking", title: "Shop 1 has nobody assigned" });
    expect(setupSummary(setupChecks(data))).toEqual({ lead: "2 setup gaps", rest: ", 2 blocking daily work. Fix them from the check below." });
  });

  it("flags people gaps and treats a shop without its own GSTIN as information", () => {
    const data = home({
      locations: [loc("Godown 1", "godown", { receivesVendorStock: true }), loc("Shop 3", "store", { hasGstin: false })],
      people: { byRole: [], active: 3, switchedOff: 1, noLocation: 1, neverSignedIn: 2, webReceiver: false },
    });
    expect([state(data, "web"), state(data, "noLocation"), state(data, "signIn"), state(data, "gstin")]).toEqual(["gap", "gap", "gap", "info"]);
    expect(setupChecks(data).find((check) => check.key === "signIn")?.title).toBe("2 accounts never signed in");
  });

  it("only checks the sections the role can see", () => {
    expect(setupChecks(home({ locations: null, people: null }))).toEqual([]);
    expect(setupChecks(home({ people: null })).map((check) => check.key)).toEqual(["receiver"]);
  });
});
