import { describe, expect, it } from "vitest";
import { setupChecks } from "@/lib/setupHome";
import { Location } from "@/models/Location";
import { Role } from "@/models/Role";
import { User } from "@/models/User";
import { getSetupHome } from "@/server/services/setupHome";
import { actorWithRole, setupTestDb } from "../setup/db";

setupTestDb();

describe("Setup Admin Home", () => {
  it("reads setup data only and flags real gaps", async () => {
    const [gd2, sh1, manager] = await Promise.all([
      Location.findOne({ code: "GD2" }).orFail(), Location.findOne({ code: "SH1" }).orFail(), Role.findOne({ slug: "manager" }).orFail(),
    ]);
    await User.create([
      { name: "Signed in", email: "a@test.local", passwordHash: "x", roleId: manager._id, locationIds: [sh1._id], lastLoginAt: new Date() },
      { name: "No location", email: "b@test.local", passwordHash: "x", roleId: manager._id, locationIds: [] },
      { name: "Switched off", email: "c@test.local", passwordHash: "x", roleId: manager._id, locationIds: [gd2._id], active: false },
    ]);
    const admin = await actorWithRole("super-admin");
    const home = await getSetupHome(admin);

    expect(home.locations?.find((location) => location.code === "GD1")).toMatchObject({ receivesVendorStock: true });
    expect(home.locations?.find((location) => location.code === "SH1")).toMatchObject({ staff: 1 });
    expect(home.locations?.find((location) => location.code === "GD2")).toMatchObject({ staff: 0 });
    expect(home.people).toMatchObject({ switchedOff: 1, noLocation: 1 });
    expect(home.people!.neverSignedIn).toBeGreaterThanOrEqual(1);
    expect(home.numbers?.find((series) => series.key === "transfer")?.next).toMatch(/^TR-\d+$/);

    const checks = setupChecks(home);
    expect(checks.find((check) => check.key === "receiver")?.state).toBe("ok");
    expect(checks.find((check) => check.key === "staffed")).toMatchObject({ state: "blocking", title: expect.stringContaining("Shop 2") });
  });

  it("gives a role without system permissions nothing", async () => {
    expect(await getSetupHome(await actorWithRole("manager-head"))).toEqual({ locations: null, people: null, numbers: null });
  });
});
