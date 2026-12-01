import { describe, expect, it } from "vitest";
import { AuditLog } from "@/models/AuditLog";
import { Location } from "@/models/Location";
import { NumberSeries } from "@/models/NumberSeries";
import { User } from "@/models/User";
import { Vendor } from "@/models/Vendor";
import { createVendor, registerVendor } from "@/server/services/vendors";
import { actorWithRole, setupTestDb } from "../setup/db";

setupTestDb();

describe("vendor registration", () => {
  it("assigns a vendor ID, validates optional fields, and audits the vendor master only", async () => {
    const gd1 = await Location.findOne({ code: "GD1" }).orFail();
    const staff = await actorWithRole("godown-staff", { locationIds: [String(gd1._id)] });
    const before = await User.countDocuments();
    await expect(registerVendor(staff, { name: "  " })).rejects.toThrow(/vendor name/);
    await expect(registerVendor(staff, { name: "Loom Supply", phone: "+91 12345" })).rejects.toThrow(/mobile number/);
    await expect(registerVendor(staff, { name: "Loom Supply", phone: "--" })).rejects.toThrow(/mobile number/);
    await expect(registerVendor(staff, { name: "Loom Supply", email: "buyer@" })).rejects.toThrow(/email address/);
    await expect(registerVendor(staff, { name: "Loom Supply", gstin: "330000000000000" })).rejects.toThrow(/GSTIN/);
    expect(await Vendor.countDocuments({ name: "Loom Supply" })).toBe(0);

    const result = await registerVendor(staff, {
      name: " Loom Supply ", contactName: " Mala ", phone: "+91 (98765) 43210", email: " OFFICE@looms.test ",
      gstin: " 33abcde1234f1z5 ", address: " 1 Loom Road ", code: "OVERRIDE", bankDetails: "ignored",
    });
    expect(result).toMatchObject({
      status: "created", vendor: {
        code: expect.stringMatching(/^XY\d+$/), name: "Loom Supply", contactName: "Mala", phone: "+919876543210",
        email: "office@looms.test", gstin: "33ABCDE1234F1Z5", address: "1 Loom Road",
      },
    });
    if (result.status !== "created") throw new Error("Expected a new vendor");
    const saved = await Vendor.findById(result.vendor.id).lean().orFail();
    expect(saved).toMatchObject({ code: result.vendor.code, name: "Loom Supply" });
    expect(saved).not.toHaveProperty("bankDetails");
    expect(await AuditLog.findOne({ entityId: result.vendor.id }).lean()).toMatchObject({ action: "vendor.create", actorName: staff.name });
    expect(await User.countDocuments()).toBe(before);
    await expect(registerVendor(staff, { name: "Name Only Supplier" })).resolves.toMatchObject({
      status: "created", vendor: { name: "Name Only Supplier", contactName: "", phone: "", email: "", gstin: "", address: "" },
    });
  });

  it("shows existing matches, supports separate suppliers and rechecks the reviewed matches before saving", async () => {
    const owner = await actorWithRole("owner");
    const existing = await Vendor.create({ code: "LEGACY1", name: "Lakshmi Looms", phone: "098765 43210", email: "silk@loom.test" });
    const existingId = String(existing._id);
    const series = await NumberSeries.findOne({ key: "vendor" }).orFail();
    await expect(registerVendor(owner, { name: "  LAKSHMI   LOOMS  " })).resolves.toMatchObject({
      status: "review", matches: [{ id: existingId, reasons: ["Business name"] }], canCreateSeparate: true,
    });
    const data = { name: "Lakshmi Looms Export", phone: "+91 98765 43210", email: "SILK@loom.test" };
    await expect(registerVendor(owner, data)).resolves.toEqual({
      status: "review", matches: [{ id: existingId, name: "Lakshmi Looms", code: "LEGACY1", active: true,
        reasons: ["Similar business name", "Mobile number", "Email address"] }], canCreateSeparate: true,
    });
    expect((await NumberSeries.findById(series._id).orFail()).next).toBe(series.next);
    await expect(createVendor(owner, data)).rejects.toMatchObject({ status: 409 });

    const reviewed = { ...data, reviewedVendorIds: [existingId] };
    await expect(registerVendor(owner, reviewed)).resolves.toMatchObject({ status: "created", vendor: { name: data.name } });
    await expect(registerVendor(owner, reviewed)).resolves.toMatchObject({
      status: "review", matches: expect.arrayContaining([expect.objectContaining({ name: data.name, reasons: expect.arrayContaining(["Business name"]) })]),
    });
    expect(await Vendor.countDocuments({ name: data.name })).toBe(1);
  });

  it("blocks an existing GSTIN even after review and serializes concurrent registrations", async () => {
    const owner = await actorWithRole("owner");
    const gstin = "33ABCDE1234F1Z5";
    const outcomes = await Promise.all([
      registerVendor(owner, { name: "Sunrise Textiles", gstin }),
      registerVendor(owner, { name: "Loom Traders", gstin }),
    ]);
    expect(outcomes.map(({ status }) => status).sort()).toEqual(["created", "review"]);
    const existing = await Vendor.findOne({ gstin }).orFail();
    await expect(registerVendor(owner, { name: "Rename Attempt", gstin, reviewedVendorIds: [existing.id] })).resolves.toMatchObject({
      status: "review", matches: [{ id: existing.id, reasons: ["GSTIN"] }], canCreateSeparate: false,
    });
    expect(await Vendor.countDocuments({ gstin })).toBe(1);
    expect(await AuditLog.countDocuments({ action: "vendor.create" })).toBe(1);
  });

  it("requires the creation grant and a receiving assignment for warehouse staff", async () => {
    const gd2 = await Location.findOne({ code: "GD2" }).orFail();
    const distribution = await actorWithRole("godown-staff", { locationIds: [String(gd2._id)] });
    const salesperson = await actorWithRole("salesperson");
    await expect(registerVendor(distribution, { name: "Blocked Supplier" })).rejects.toMatchObject({ status: 403 });
    await expect(createVendor(distribution, { name: "Blocked Supplier" })).rejects.toMatchObject({ status: 403 });
    await expect(registerVendor(salesperson, { name: "Blocked Supplier" })).rejects.toMatchObject({ status: 403 });
    expect(await Vendor.countDocuments({ name: "Blocked Supplier" })).toBe(0);
  });
});
