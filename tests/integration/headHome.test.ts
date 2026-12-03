import { describe, expect, it } from "vitest";
import { oldestDecision, problemsAt } from "@/lib/headHome";
import { Location } from "@/models/Location";
import { StockCount } from "@/models/StockCount";
import { Transfer } from "@/models/Transfer";
import { getHeadHome } from "@/server/services/headHome";
import { getOwnerMoney } from "@/server/services/ownerHome";
import { receiveStock } from "@/server/services/receiving";
import { approveTransfer, createTransfer, dispatchTransfer, receiveTransfer } from "@/server/services/transfers";
import { createVendor } from "@/server/services/vendors";
import { actorWithRole, setupTestDb } from "../setup/db";

setupTestDb();

const DAY = 86_400_000;

async function fixture() {
  const locations = await Location.find({ code: { $in: ["GD1", "GD2", "SH1", "SH2", "SH4", "WEB"] } }).lean();
  const id = (code: string) => String(locations.find((loc) => loc.code === code)!._id);
  const [owner, head, staff, shop1, shop2] = await Promise.all([
    actorWithRole("owner"), actorWithRole("manager-head"),
    actorWithRole("godown-staff", { locationIds: [id("GD2")] }),
    actorWithRole("manager", { locationIds: [id("SH1")], name: "Shop 1 Manager" }),
    actorWithRole("manager", { locationIds: [id("SH2")], name: "Shop 2 Manager" }),
  ]);
  const vendor = await createVendor(owner, { name: "Head home weaver" });
  const product = await receiveStock(owner, {
    name: "Mysore Silk", hsn: "5007", category: "Silk saree", quantity: 10, mrp: 4200, locationId: id("GD2"), vendorId: vendor.id,
  });
  const line = (qty: number) => [{ productId: product.productId, sku: product.sku, qty }];
  return { owner, head, staff, shop1, shop2, id, product, line };
}

describe("Manager Head Home", () => {
  it("splits decisions by type, checks godown supply and flags stuck transfers", async () => {
    const { head, staff, shop1, shop2, id, product, line } = await fixture();

    // Approved and dispatched 3 days ago: still on the road, and one piece arrives short.
    const late = await createTransfer(shop1, { fromLocationId: id("GD2"), toLocationId: id("SH1"), lines: line(2) });
    await approveTransfer(head, late.id);
    await dispatchTransfer(staff, late.id, { codes: product.codes.slice(0, 2) });
    await Transfer.updateOne({ _id: late.id }, { $set: { dispatchedAt: new Date(Date.now() - 3 * DAY) } });

    // Approved 3 days ago and never sent: its 3 pieces stay kept aside at Godown 2.
    const held = await createTransfer(shop2, { fromLocationId: id("GD2"), toLocationId: id("SH2"), lines: line(3) });
    await approveTransfer(head, held.id);
    await Transfer.updateOne({ _id: held.id }, { $set: { approvedAt: new Date(Date.now() - 3 * DAY) } });

    // Two requests waiting: one Godown 2 can supply (5 free pieces left), one it cannot.
    const fits = await createTransfer(shop1, { fromLocationId: id("GD2"), toLocationId: id("SH1"), lines: line(4) });
    const tooBig = await createTransfer(shop2, { fromLocationId: id("GD2"), toLocationId: id("SH2"), lines: line(5) });
    await Transfer.updateOne({ _id: tooBig.id }, { $set: { lines: line(8), createdAt: new Date(Date.now() - DAY) } },
      { timestamps: false, overwriteImmutable: true });

    // A stock count waiting for review at Godown 1.
    await StockCount.create({
      reference: "SC-TEST1", locationId: id("GD1"), locationName: "Godown 1", status: "review",
      missing: ["X-001"], createdBy: head.id,
    });

    const home = await getHeadHome(head);
    expect(home.requests?.total).toBe(2);
    const [newer, older] = home.requests!.rows;
    expect(newer).toMatchObject({ ref: fits.ref, amount: 4, available: 4, since: fits.createdAt });
    expect(older).toMatchObject({ ref: tooBig.ref, amount: 8, available: 5, from: { name: "Godown 2" }, to: { name: "Shop 2" } });

    expect(home.onTheRoad.map((alert) => alert.ref)).toEqual([late.ref]);
    expect(home.notSent).toMatchObject([{ ref: held.ref, pieces: 3, from: { name: "Godown 2" }, to: { name: "Shop 2" } }]);
    expect(home.counts).toMatchObject({ total: 1, rows: [{ ref: "SC-TEST1", amount: 1, at: { name: "Godown 1" } }] });

    const now = Date.parse(home.generatedAt);
    expect(problemsAt(home, id("SH1"), now)).toBe(1);
    expect(problemsAt(home, id("GD2"), now)).toBe(1);
    expect(problemsAt(home, id("GD1"), now)).toBe(1);
    expect(oldestDecision(home)?.decision.ref).toBe(tooBig.ref);

    const gd2 = home.locations.find((location) => location.code === "GD2")!;
    expect(gd2).toMatchObject({ available: 5, salesToday: null });
    expect(home.locations.find((location) => location.code === "SH1")).toMatchObject({ arriving: 2, salesToday: 0 });
    expect(home.sales).toMatchObject({ today: 0, week: 0 });
    // Every shop gets a sales bar, even with no sales this week.
    expect(home.sales?.byLocation.map((row) => row.name)).toEqual(expect.arrayContaining(["Shop 1", "Shop 2"]));
    expect(home.sales?.byLocation.every((row) => row.type !== "godown")).toBe(true);

    // Receiving one of two pieces with a shortage report puts the transfer in Missing pieces.
    await receiveTransfer(shop1, late.id, { codes: [product.codes[0]], final: true, missingCodes: [product.codes[1]], reason: "fewer_arrived" });
    const after = await getHeadHome(head);
    expect(after.missing).toMatchObject({ total: 1, rows: [{ ref: late.ref, amount: 1, detail: expect.stringContaining("reported by Shop 1 Manager") }] });
    expect(after.onTheRoad).toEqual([]);
  });

  it("focuses on one location and refuses locations outside the role", async () => {
    const { head, shop1, id, line } = await fixture();
    const request = await createTransfer(shop1, { fromLocationId: id("GD2"), toLocationId: id("SH1"), lines: line(1) });
    const atShop2 = await getHeadHome(head, id("SH2"));
    expect(atShop2.focus).toMatchObject({ name: "Shop 2" });
    expect(atShop2.requests?.total).toBe(0);
    expect((await getHeadHome(head, id("SH1"))).requests?.rows[0]).toMatchObject({ ref: request.ref });
    await expect(getHeadHome(shop1, id("SH2"))).rejects.toMatchObject({ status: 403 });
  });
});

describe("Owner Home", () => {
  it("adds owner-only vendor bills and money, and keeps staff receiving off the owner's decisions", async () => {
    const { owner, head, id } = await fixture();
    const vendor = await createVendor(owner, { name: "Draft bill weaver" });
    // Received without a cost price: the vendor bill waits for an amount.
    const unpriced = await receiveStock(owner, { name: "Unpriced Silk", hsn: "5007", category: "Silk saree", quantity: 4, mrp: 3000, locationId: id("GD1"), vendorId: vendor.id });
    const transfer = await createTransfer(owner, { fromLocationId: id("GD1"), toLocationId: id("GD2"), direct: true });
    await dispatchTransfer(owner, transfer.id, { codes: unpriced.codes.slice(0, 1) });

    const ownerHome = await getHeadHome(owner);
    // The fixture's own delivery has no cost price either, so two bills wait for an amount.
    expect(ownerHome.bills?.total).toBe(2);
    expect(ownerHome.bills?.rows).toContainEqual(expect.objectContaining({ kind: "bill", ref: unpriced.receiptRef, amount: 4, at: expect.objectContaining({ name: "Draft bill weaver" }) }));
    expect(ownerHome.receiving).toBeNull();
    expect((await getHeadHome(head)).bills).toBeNull();

    const money = await getOwnerMoney(owner);
    expect(money.dues).toMatchObject({ drafts: 2 });
    expect(money.forecast).toMatchObject({ total: expect.any(Number), low: expect.any(Number), high: expect.any(Number) });
    await expect(getOwnerMoney(head)).resolves.toMatchObject({ dues: null, margin: null });
  });
});
