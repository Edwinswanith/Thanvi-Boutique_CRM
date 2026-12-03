import { describe, expect, it } from "vitest";
import { nextGodownAction, UNHELD_REQUEST } from "@/lib/godownHome";
import { Location } from "@/models/Location";
import { Transfer } from "@/models/Transfer";
import { getGodownHome } from "@/server/services/godownHome";
import { receiveStock } from "@/server/services/receiving";
import { approveTransfer, createTransfer, dispatchTransfer, receiveTransfer } from "@/server/services/transfers";
import { createVendor } from "@/server/services/vendors";
import { actorWithRole, setupTestDb } from "../setup/db";

setupTestDb();

async function fixture() {
  const locations = await Location.find({ code: { $in: ["GD1", "GD2", "SH1", "SH2", "WEB"] } }).lean();
  const id = (code: string) => String(locations.find((loc) => loc.code === code)!._id);
  const [owner, head, staff, manager] = await Promise.all([
    actorWithRole("owner"), actorWithRole("manager-head"),
    actorWithRole("godown-staff", { locationIds: [id("GD2")], name: "G2 Staff" }),
    actorWithRole("manager", { locationIds: [id("SH1")] }),
  ]);
  const vendor = await createVendor(owner, { name: "Home test weaver" });
  const receive = (code: string, quantity: number) => receiveStock(owner, {
    name: "Kanchi Silk " + code, hsn: "5007", category: "Silk saree", quantity, mrp: 3540, locationId: id(code), vendorId: vendor.id,
  });
  return { owner, head, staff, manager, id, receive };
}

describe("godown distribution Home", () => {
  it("splits arriving stock, shop requests and direct transfers with real counts", async () => {
    const { owner, head, staff, manager, id, receive } = await fixture();
    const atG1 = await receive("GD1", 6);
    const atG2 = await receive("GD2", 10);

    // Godown 1 sends 4 pieces; Godown 2 has scanned 1 of them so far.
    const inbound = await createTransfer(owner, { fromLocationId: id("GD1"), toLocationId: id("GD2"), direct: true });
    await dispatchTransfer(owner, inbound.id, { codes: atG1.codes.slice(0, 4) });
    await receiveTransfer(staff, inbound.id, { codes: [atG1.codes[0]] });

    // A shop request approved by Manager Head keeps 3 pieces aside.
    const request = await createTransfer(manager, {
      fromLocationId: id("GD2"), toLocationId: id("SH1"), lines: [{ productId: atG2.productId, sku: atG2.sku, qty: 3 }],
    });
    await approveTransfer(head, request.id);
    // An approval made before reservations existed: no pieces are held.
    await Transfer.create({
      ref: "TR-LEGACY", fromLocationId: id("GD2"), toLocationId: id("SH2"), status: "approved", direct: false,
      lines: [{ productId: atG2.productId, sku: atG2.sku, qty: 2 }], requestedBy: "Old manager", approvedBy: "Old head", approvedAt: new Date(),
    });

    // Two direct transfers started at Godown 2: one planned, one chosen by scanning.
    const planned = await createTransfer(staff, {
      fromLocationId: id("GD2"), toLocationId: id("WEB"), direct: true, planned: true, reason: "online_allocation",
      lines: [{ productId: atG2.productId, sku: atG2.sku, qty: 2 }],
    });
    const scan = await createTransfer(staff, { fromLocationId: id("GD2"), toLocationId: id("SH2"), direct: true });
    // Work at another godown never shows on this Home.
    await createTransfer(owner, { fromLocationId: id("GD1"), toLocationId: id("SH1"), direct: true });

    const home = await getGodownHome(staff);
    expect(home.location).toMatchObject({ id: id("GD2"), name: "Godown 2" });
    expect(home.available).toBe(8); // 10 original + 1 received - 3 reserved
    expect(home.incoming).toBe(3);

    expect(home.arriving?.total).toBe(1);
    expect(home.arriving?.rows[0]).toMatchObject({ ref: inbound.ref, pieces: 4, received: 1, from: { name: "Godown 1" }, to: { name: "Godown 2" } });

    expect(home.requests?.total).toBe(2);
    const [held, legacy] = home.requests!.rows;
    expect(held).toMatchObject({ ref: request.ref, pieces: 3, products: 1, held: true, issue: null, to: { name: "Shop 1" } });
    expect(legacy).toMatchObject({ ref: "TR-LEGACY", pieces: 2, held: false, issue: UNHELD_REQUEST });

    expect(home.direct?.total).toBe(2);
    expect(home.direct!.rows.map((task) => task.ref)).toEqual([planned.ref, scan.ref]);
    expect(home.direct!.rows[0]).toMatchObject({ planned: true, pieces: 2, reason: "Online stock allocation", by: "G2 Staff" });
    expect(home.direct!.rows[1]).toMatchObject({ planned: false, pieces: null });

    const sending = Object.fromEntries(home.destinations.map((place) => [place.code, place.sending]));
    expect(sending).toMatchObject({ SH1: 1, SH2: 2, WEB: 1, SH3: 0 });
    expect(home.destinations.some((place) => place.type === "godown")).toBe(false);

    expect(nextGodownAction(home)).toMatchObject({ lane: "arriving", task: { ref: inbound.ref } });
  });

  it("points at a problem transfer before ordinary work once nothing is arriving", async () => {
    const { staff, id, receive } = await fixture();
    const atG2 = await receive("GD2", 2);
    await createTransfer(staff, { fromLocationId: id("GD2"), toLocationId: id("SH1"), direct: true });
    await Transfer.create({
      ref: "TR-OLD", fromLocationId: id("GD2"), toLocationId: id("SH2"), status: "approved", direct: false,
      lines: [{ productId: atG2.productId, sku: atG2.sku, qty: 1 }], requestedBy: "A", approvedBy: "B", approvedAt: new Date(),
    });
    const home = await getGodownHome(staff);
    expect(home.arriving).toEqual({ total: 0, rows: [] });
    expect(nextGodownAction(home)).toMatchObject({ lane: "requests", task: { ref: "TR-OLD" }, text: "Check TR-OLD first" });
  });

  it("refuses another location and hides lanes the role cannot work on", async () => {
    const { staff, id } = await fixture();
    await expect(getGodownHome(staff, id("GD1"))).rejects.toMatchObject({ status: 403 });
    const viewer = await actorWithRole("salesperson", { locationIds: [id("SH1")] });
    const home = await getGodownHome(viewer);
    expect(home.requests).toBeNull();
    expect(home.direct).toBeNull();
    expect(home.location).toBeNull();
  });
});
