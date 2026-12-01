import { describe, expect, it } from "vitest";
import { receivingStart } from "@/lib/receivingHome";
import { Bin } from "@/models/Bin";
import { Item } from "@/models/Item";
import { Location } from "@/models/Location";
import { getReceivingHome } from "@/server/services/receivingHome";
import { receiveStock } from "@/server/services/receiving";
import { createTransfer, dispatchTransfer } from "@/server/services/transfers";
import { createVendor } from "@/server/services/vendors";
import { actorWithRole, setupTestDb } from "../setup/db";

setupTestDb();

async function fixture() {
  const locations = await Location.find({ code: { $in: ["GD1", "GD2", "SH1"] } }).lean();
  const id = (code: string) => String(locations.find((loc) => loc.code === code)!._id);
  const [owner, staff, distribution] = await Promise.all([
    actorWithRole("owner"),
    actorWithRole("godown-staff", { locationIds: [id("GD1")], name: "G1 Staff" }),
    actorWithRole("godown-staff", { locationIds: [id("GD2")] }),
  ]);
  const vendor = await createVendor(owner, { name: "Karaikudi Handlooms" });
  return { owner, staff, distribution, id, vendor };
}

describe("Godown 1 receiving Home", () => {
  it("shows today's receipts, pieces without a bin, transfers to send and stock on the road", async () => {
    const { staff, id, vendor } = await fixture();
    const silk = await receiveStock(staff, { name: "Kanchi Silk", hsn: "5007", category: "Silk saree", quantity: 5, mrp: 4200, locationId: id("GD1"), vendorId: vendor.id });
    const cotton = await receiveStock(staff, { name: "Chettinad Cotton", hsn: "5208", category: "Cotton saree", quantity: 3, mrp: 1600, locationId: id("GD1"), vendorId: vendor.id });
    const [bin] = await Bin.create([{ locationId: id("GD1"), code: "R1-S1" }]);
    await Item.updateMany({ code: { $in: cotton.codes } }, { $set: { binId: bin._id } });

    // One transfer sent to Godown 2 (2 pieces on the road), one planned and not sent yet.
    const sent = await createTransfer(staff, { fromLocationId: id("GD1"), toLocationId: id("GD2"), direct: true });
    await dispatchTransfer(staff, sent.id, { codes: silk.codes.slice(0, 2) });
    const planned = await createTransfer(staff, {
      fromLocationId: id("GD1"), toLocationId: id("GD2"), direct: true, planned: true, reason: "replenishment",
      lines: [{ productId: silk.productId, sku: silk.sku, qty: 2 }],
    });

    const home = await getReceivingHome(staff);
    expect(home.location).toMatchObject({ code: "GD1" });
    expect(home.nextStop).toMatchObject({ name: "Godown 2" });
    expect(home.available).toBe(6);
    expect(home.receipts).toHaveLength(2);
    expect(home.receipts.map((receipt) => receipt.product).sort()).toEqual(["Chettinad Cotton", "Kanchi Silk"]);
    expect(home.receipts.find((receipt) => receipt.product === "Kanchi Silk")).toMatchObject({ pieces: 5, vendor: "Karaikudi Handlooms" });
    expect(home.unshelved).toMatchObject({ total: 3, products: [{ name: "Kanchi Silk", pieces: 3 }] });
    expect(home.send).toMatchObject({ total: 1, rows: [{ ref: planned.ref, kind: "planned", pieces: 2, by: "G1 Staff" }] });
    expect(home.onTheWay).toMatchObject({ total: 1, rows: [{ ref: sent.ref, pieces: 2, received: 0, to: { name: "Godown 2" } }] });
    expect(home.incoming).toEqual({ total: 0, rows: [] });
    expect(receivingStart(home)).toBe("send");
  });

  it("never shows another godown's work and refuses locations outside the role", async () => {
    const { staff, distribution, id } = await fixture();
    await expect(getReceivingHome(staff, id("GD2"))).rejects.toMatchObject({ status: 403 });
    const other = await getReceivingHome(distribution);
    expect(other.location).toMatchObject({ code: "GD2" });
    expect(other.receipts).toEqual([]);
  });
});
