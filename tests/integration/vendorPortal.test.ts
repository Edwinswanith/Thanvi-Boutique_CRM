import { describe, expect, it } from "vitest";
import { can } from "@/server/actor";
import { loadActor } from "@/server/auth/actor";
import { Location } from "@/models/Location";
import { Vendor } from "@/models/Vendor";
import { VendorBill } from "@/models/VendorBill";
import { VendorPayment } from "@/models/VendorPayment";
import { recordPayment, updateBill } from "@/server/services/payables";
import { receiveStock } from "@/server/services/receiving";
import { createTransfer, dispatchTransfer } from "@/server/services/transfers";
import { createUser, listUsers, updateUser } from "@/server/services/users";
import { getVendorDashboard, getVendorDeliveries, getVendorInvoice, getVendorInvoices, getVendorProfile } from "@/server/services/vendorPortal";
import { actorWithRole, setupTestDb } from "../setup/db";

setupTestDb();

describe("supplier portal", () => {
  it("links an active supplier through the Owner and protects that assignment from other roles", async () => {
    const [owner, setup, vendorActor, location] = await Promise.all([
      actorWithRole("owner"), actorWithRole("super-admin"), actorWithRole("vendor"), Location.findOne({ code: "GD1" }).orFail(),
    ]);
    const first = await Vendor.create({ code: "SUP-A", name: "Test Silk Weavers" });
    const inactive = await Vendor.create({ code: "SUP-B", name: "Inactive supplier", active: false });
    const user = await createUser(setup, {
      name: "Supplier contact", email: "supplier@test.local", password: "supplier-test1",
      roleId: vendorActor.role.id, phone: "5550100", locationIds: [location.id],
    });
    expect(await getVendorDashboard((await loadActor(user.id))!)).toBeNull();
    await expect(updateUser(setup, user.id, { vendorId: first.id })).rejects.toMatchObject({ status: 403 });
    await expect(updateUser(owner, user.id, { vendorId: inactive.id })).rejects.toMatchObject({ status: 422 });
    const linked = await updateUser(owner, user.id, { vendorId: first.id });
    expect(linked).toMatchObject({ vendorId: first.id, phone: "5550100", locationIds: [location.id] });
    expect((await listUsers(setup))[0]).not.toHaveProperty("vendorId");
    await expect(updateUser(setup, user.id, { password: "replacement-test1" })).rejects.toMatchObject({ status: 403 });

    const assigned = (await loadActor(user.id))!;
    expect(await getVendorProfile(assigned)).toMatchObject({ code: "SUP-A", name: "Test Silk Weavers", account: { email: "supplier@test.local" } });
    expect(await getVendorDeliveries(assigned, 1)).toMatchObject({ rows: [], totals: { deliveries: 0, pieces: 0 } });
    expect(await getVendorInvoices(assigned, 1)).toMatchObject({ rows: [], total: 0, totals: { billed: 0, paid: 0, outstanding: 0 } });
    expect(await getVendorProfile({ ...assigned, vendorId: inactive.id })).toBeNull();
    expect(await getVendorDeliveries({ ...assigned, vendorId: "0".repeat(24) }, 1)).toBeNull();
    await expect(getVendorDashboard(owner)).rejects.toMatchObject({ status: 403 });
    expect(can(assigned, "inventory.create")).toBe(false);
    expect(can(assigned, "payables.create")).toBe(false);

    await updateUser(owner, user.id, { roleId: (await actorWithRole("manager")).role.id });
    expect((await loadActor(user.id))?.vendorId).toBeNull();
    await expect(updateUser(owner, user.id, { vendorId: first.id })).rejects.toMatchObject({ status: 422 });
  });

  it("counts original receipts across stock movements and scopes invoices and payment history to the supplier", async () => {
    const [owner, vendor, godown, shop] = await Promise.all([
      actorWithRole("owner"), actorWithRole("vendor"), Location.findOne({ code: "GD1" }).orFail(), Location.findOne({ code: "SH1" }).orFail(),
    ]);
    const staff = await actorWithRole("godown-staff", { locationIds: [godown.id] });
    const a = await Vendor.create({ code: "SUP-A", name: "Test Silk Weavers" });
    const b = await Vendor.create({ code: "SUP-B", name: "Other Supplier" });
    const supplier = { ...vendor, vendorId: a.id };
    const otherSupplier = { ...vendor, vendorId: b.id };
    const fields = { locationId: godown.id, category: "Silk saree", hsn: "5007", mrp: 2000 };
    const supplied = await receiveStock(staff, { ...fields, vendorId: a.id, name: "Shared Silk Saree", quantity: 2 });
    const other = await receiveStock(owner, { locationId: godown.id, vendorId: b.id, existingSku: supplied.sku, quantity: 1, costPrice: 450 });
    await receiveStock(staff, { ...fields, vendorId: a.id, name: "Unpriced Delivery", quantity: 1 });
    const second = await receiveStock(owner, { ...fields, vendorId: a.id, name: "Paid Delivery", quantity: 1, costPrice: 700 });

    const firstBill = await VendorBill.findOne({ receiptRef: supplied.receiptRef }).orFail();
    const secondBill = await VendorBill.findOne({ receiptRef: second.receiptRef }).orFail();
    const otherBill = await VendorBill.findOne({ receiptRef: other.receiptRef }).orFail();
    await updateBill(owner, firstBill.id, { amount: 1000, vendorInvoiceNo: "SUP-A-101", dueDate: "2020-01-02" });
    await recordPayment(owner, firstBill.id, { amount: 300, mode: "upi", reference: "UTR-123", note: "Internal note" });
    await recordPayment(owner, secondBill.id, { amount: 700, mode: "bank" });
    await VendorPayment.create({ billId: firstBill.id, vendorId: b.id, amount: 999, mode: "cash", paidAt: new Date("2099-01-01"), reference: "OTHER-PAYMENT" });
    const transfer = await createTransfer(owner, { fromLocationId: godown.id, toLocationId: shop.id, direct: true });
    await dispatchTransfer(owner, transfer.id, { codes: [supplied.codes[0]] });

    const home = await getVendorDashboard(supplier);
    expect(home).toMatchObject({
      deliveries: { totals: { deliveries: 3, pieces: 4 } },
      invoices: { billed: 170_000, paid: 100_000, outstanding: 70_000, overdue: 1, drafts: 1 },
    });
    // Home: open bills by due date (the paid one drops out), the last payment and each delivery's bill stage.
    expect(home!.openBills.map((bill) => [bill.reference, bill.status, bill.outstanding, bill.overdue])).toEqual([
      ["SUP-A-101", "partial", 70_000, true],
      [expect.any(String), "draft", null, false],
    ]);
    expect(home!.lastPayment).toMatchObject({ amount: 70_000, mode: "bank" });
    expect(home!.deliveries.rows.find((row) => row.receiptRef === supplied.receiptRef)?.bill).toBe("partial");
    expect(home!.deliveries.rows.find((row) => row.receiptRef === second.receiptRef)?.bill).toBe("paid");
    expect((await getVendorDeliveries(supplier, 1))?.rows).toContainEqual(expect.objectContaining({
      receiptRef: supplied.receiptRef, quantity: 2, location: "Godown 1", product: "Shared Silk Saree", sku: supplied.sku,
    }));
    expect((await getVendorDeliveries(otherSupplier, 1))?.rows).toMatchObject([{ receiptRef: other.receiptRef, quantity: 1, sku: supplied.sku }]);
    const invoices = await getVendorInvoices(supplier, 1);
    expect(invoices?.total).toBe(3);
    expect(invoices?.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ status: "draft", amount: null, outstanding: null, lastPaymentAt: null }),
      expect.objectContaining({ status: "paid", outstanding: 0 }),
      expect.objectContaining({ status: "partial", outstanding: 70_000, reference: "SUP-A-101", lastPaymentAt: expect.any(String) }),
    ]));
    const detail = await getVendorInvoice(supplier, firstBill.id);
    expect(detail?.payments).toMatchObject([{ amount: 30_000, reference: "UTR-123", mode: "upi" }]);
    expect(detail?.payments[0]).not.toHaveProperty("note");
    expect(detail?.payments[0]).not.toHaveProperty("recordedBy");
    expect(invoices?.rows.find(({ id }) => id === firstBill.id)?.lastPaymentAt).toBe(detail?.payments[0].paidAt);
    await expect(getVendorInvoice(supplier, otherBill.id)).rejects.toMatchObject({ status: 404 });
    await expect(getVendorInvoice(otherSupplier, firstBill.id)).rejects.toMatchObject({ status: 404 });
  });
});
