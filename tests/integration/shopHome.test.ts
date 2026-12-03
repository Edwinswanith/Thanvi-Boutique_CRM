import { Types } from "mongoose";
import { describe, expect, it } from "vitest";
import { Invoice } from "@/models/Invoice";
import { Location } from "@/models/Location";
import { StockCount } from "@/models/StockCount";
import { Transfer } from "@/models/Transfer";
import { createInvoice, previewInvoice } from "@/server/services/invoices";
import { receiveStock } from "@/server/services/receiving";
import { getReceivingHome } from "@/server/services/receivingHome";
import { getShopHome } from "@/server/services/shopHome";
import { approveTransfer, createTransfer, dispatchTransfer } from "@/server/services/transfers";
import { createVendor } from "@/server/services/vendors";
import { actorWithRole, setupTestDb } from "../setup/db";

setupTestDb();

describe("Shop Manager Home", () => {
  it("shows stock sent here, this shop's requests, today's counter and counts to approve", async () => {
    await Location.updateOne({ code: "SH1" }, { $set: { gstin: "33ABCDE1234F1Z5" } });
    const locations = await Location.find({ code: { $in: ["GD2", "SH1", "SH2"] } }).lean();
    const id = (code: string) => String(locations.find((loc) => loc.code === code)!._id);
    const [owner, head, staff, manager, other, asha] = await Promise.all([
      actorWithRole("owner"), actorWithRole("manager-head"),
      actorWithRole("godown-staff", { locationIds: [id("GD2")] }),
      actorWithRole("manager", { locationIds: [id("SH1")], name: "Shop 1 Manager" }),
      actorWithRole("manager", { locationIds: [id("SH2")], name: "Shop 2 Manager" }),
      actorWithRole("salesperson", { locationIds: [id("SH1")], name: "Asha" }),
    ]);
    const vendor = await createVendor(owner, { name: "Shop home weaver" });
    const silk = await receiveStock(owner, { name: "Mysore Silk", hsn: "5007", category: "Silk saree", quantity: 10, mrp: 4200, locationId: id("GD2"), vendorId: vendor.id });
    const sold = await receiveStock(owner, { name: "Cotton", hsn: "5208", category: "Cotton saree", quantity: 2, mrp: 1500, locationId: id("SH1"), vendorId: vendor.id });
    const line = (qty: number) => [{ productId: silk.productId, sku: silk.sku, qty }];

    // One request on the way (2 pieces), one approved, one waiting; another shop's request stays hidden.
    const sent = await createTransfer(manager, { fromLocationId: id("GD2"), toLocationId: id("SH1"), lines: line(2) });
    await approveTransfer(head, sent.id);
    await dispatchTransfer(staff, sent.id, { codes: silk.codes.slice(0, 2) });
    const approved = await createTransfer(manager, { fromLocationId: id("GD2"), toLocationId: id("SH1"), lines: line(3) });
    await approveTransfer(head, approved.id);
    const waiting = await createTransfer(manager, { fromLocationId: id("GD2"), toLocationId: id("SH1"), lines: line(1) });
    await createTransfer(other, { fromLocationId: id("GD2"), toLocationId: id("SH2"), lines: line(1) });

    // Two bills today: one paid in cash, one waiting for an online payment.
    const bill = async (code: string) => {
      const body = { locationId: id("SH1"), lines: [{ code }], payment: { mode: "cash" }, customer: { name: "Priya" } };
      const preview = await previewInvoice(asha, body);
      return createInvoice(asha, { ...body, expectedGrandTotal: preview.totals.grandTotal });
    };
    const paid = await bill(sold.codes[0]);
    const open = await bill(sold.codes[1]);
    await Invoice.updateOne({ _id: open.id }, { $set: { status: "open" } });

    await StockCount.create({ reference: "SC-SHOP1", locationId: id("SH1"), locationName: "Shop 1", status: "review", missing: ["X-1", "X-2"], createdBy: manager.id });
    await StockCount.create({ reference: "SC-SHOP2", locationId: id("SH2"), locationName: "Shop 2", status: "review", missing: ["X-3"], createdBy: other.id });

    const home = await getShopHome(manager);
    expect(home.location).toMatchObject({ name: "Shop 1" });
    expect(home.source).toMatchObject({ name: "Godown 2" });
    expect(home.available).toBe(0);
    expect(home.arriving).toBe(2);
    expect(home.incoming).toMatchObject({ total: 1, rows: [{ ref: sent.ref, pieces: 2, received: 0, status: "in_transit" }] });
    expect(home.requests?.total).toBe(3);
    expect(home.requests?.rows.map((row) => [row.ref, row.status])).toEqual([
      [waiting.ref, "requested"], [approved.ref, "approved"], [sent.ref, "in_transit"],
    ]);
    expect(home.requests?.rows[1]).toMatchObject({ pieces: 3, products: 1, by: head.name });
    const paidTotal = (await Invoice.findById(paid.id).lean())?.totals?.grandTotal;
    expect(home.counter).toMatchObject({
      today: paidTotal, yesterday: 0, bills: 2, staff: [{ name: "Asha", bills: 1, amount: paidTotal }],
      waiting: { total: 1, rows: [{ id: open.id, customer: "Priya" }] },
    });
    expect(home.counts).toMatchObject({ total: 1, rows: [{ ref: "SC-SHOP1", differences: 2 }] });

    await expect(getShopHome(manager, id("SH2"))).rejects.toMatchObject({ status: 403 });
    // A role with no store gets an empty Home.
    expect((await getShopHome(staff)).location).toBeNull();
  });

  it("shows the latest dispatches and counts unreceived pieces beyond the Home preview", async () => {
    const locations = await Location.find({ code: { $in: ["GD1", "GD2", "SH1", "SH2"] } }).lean();
    const id = (code: string) => String(locations.find((loc) => loc.code === code)!._id);
    const [manager, staff] = await Promise.all([
      actorWithRole("manager", { locationIds: [id("SH1")] }),
      actorWithRole("godown-staff", { locationIds: [id("GD1")] }),
    ]);
    const piece = (code: string, received: boolean) => ({ itemId: new Types.ObjectId(), code, received });
    const fromLocationId = id("GD1");
    const toLocationId = id("SH1");
    const shipments = Array.from({ length: 51 }, (_, index) => ({
      ref: `TR-HOME-${index}`, fromLocationId, toLocationId, direct: true, status: "in_transit",
      createdAt: new Date(Date.UTC(2025, 11, 31, 0, 50 - index)),
      dispatchedAt: new Date(Date.UTC(2026, 0, 1, 0, index)),
      items: [piece(`SHIP-${index}-1`, false), piece(`SHIP-${index}-2`, true)],
    }));
    const legacySentAt = new Date(Date.UTC(2026, 0, 1, 0, 49, 30));
    await Transfer.insertMany([
      ...shipments,
      { ref: "TR-LEGACY", fromLocationId, toLocationId, status: "in_transit", createdAt: legacySentAt, items: [piece("LEGACY-1", false)] },
      { ref: "TR-CLOSED-SHORT", fromLocationId, toLocationId, status: "received", items: [piece("CLOSED-1", false)] },
      { ref: "TR-OTHER-SHOP", fromLocationId: id("GD2"), toLocationId: id("SH2"), status: "in_transit", items: [piece("OTHER-1", false)] },
    ]);

    const [shop, godown] = await Promise.all([getShopHome(manager), getReceivingHome(staff)]);
    expect(shop.arriving).toBe(52);
    expect(shop.incoming).toMatchObject({
      total: 52,
      rows: [
        { ref: "TR-HOME-50", since: shipments[50].dispatchedAt.toISOString(), received: 1 },
        { ref: "TR-LEGACY", since: legacySentAt.toISOString(), received: 0 },
        { ref: "TR-HOME-49", received: 1 },
      ],
    });
    expect(godown.onTheWay).toMatchObject({
      total: 52, pieces: 52, rows: [{ ref: "TR-LEGACY" }, { ref: "TR-HOME-0" }, { ref: "TR-HOME-1" }],
    });
  });
});
