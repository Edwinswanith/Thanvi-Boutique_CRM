import { describe, expect, it } from "vitest";
import { Item } from "@/models/Item";
import { Location } from "@/models/Location";
import { StockMovement } from "@/models/StockMovement";
import { AuditLog } from "@/models/AuditLog";
import { createBinGrid, listBins } from "@/server/services/bins";
import { searchInventory, SEARCH_PAGE_SIZE } from "@/server/services/inventorySearch";
import { receiveStock } from "@/server/services/receiving";
import { createVendor } from "@/server/services/vendors";
import { actorWithRole, setupTestDb } from "../setup/db";

setupTestDb();

const locId = async (code: string) => String((await Location.findOne({ code }).orFail().lean())._id);

/** TB1000 "Royal Blue Silk Saree…" ×10 in Godown 1, plus a second Royal Blue product for name matching. */
async function scenario() {
  const owner = await actorWithRole("owner");
  const [gd1, sh1] = await Promise.all([locId("GD1"), locId("SH1")]);
  const vendor = await createVendor(owner, { name: "Kanchi Weavers" });
  await createBinGrid(owner, { locationId: gd1, racks: 1, shelves: 1 });
  const [bin] = await listBins(owner, gd1);
  const silk = await receiveStock(owner, {
    vendorId: vendor.id, locationId: gd1, binId: bin.id, name: "Royal Blue Silk Saree with Golden Zari Border",
    category: "Silk saree", hsn: "5007", mrp: 4_500, costPrice: 2_800, quantity: 10, color: "Royal blue", fabric: "Silk",
  });
  const cotton = await receiveStock(owner, {
    vendorId: vendor.id, locationId: gd1, name: "Royal Blue Cotton Saree", category: "Cotton saree", hsn: "5208", mrp: 1_200, quantity: 2,
  });
  return {
    owner, gd1, sh1, silk, cotton, vendor,
    godown: await actorWithRole("godown-staff", { locationIds: [gd1] }),
    manager: await actorWithRole("manager", { locationIds: [sh1] }),
    salesperson: await actorWithRole("salesperson", { locationIds: [gd1] }),
  };
}

describe("unified inventory search", () => {
  it("finds the product summary for an exact SKU, case- and space-insensitive", async () => {
    const { owner, silk } = await scenario();
    const result = await searchInventory(owner, { q: `  ${silk.sku.toLowerCase()} ` });
    expect(result.piece).toBeNull();
    expect(result.product?.product).toMatchObject({ sku: silk.sku, name: "Royal Blue Silk Saree with Golden Zari Border", mrp: 450_000 });
    expect(result.product?.totals).toMatchObject({ available: 10, reserved: 0, in_transit: 0, sold: 0 });
    expect(result.product?.locations.map((l) => l.code)).toEqual(["GD1"]);
    expect(result.matches.rows.map((r) => r.sku)).not.toContain(silk.sku);
  });

  it("finds one physical piece by barcode with its parent product, bin and goods receipt", async () => {
    const { owner, silk } = await scenario();
    const code = `${silk.sku}-001`;
    const result = await searchInventory(owner, { q: code.toLowerCase() });
    expect(result.product).toBeNull();
    expect(result.piece).toMatchObject({ code, sku: silk.sku, productId: silk.productId, status: "available", receiptRef: silk.receiptRef });
    expect(result.piece?.bin?.code).toBeTruthy();
    expect(result.piece?.vendor?.name).toBe("Kanchi Weavers");
  });

  it("matches full names, partial names in any word order, category and colour", async () => {
    const { owner, silk, cotton } = await scenario();
    const skus = async (q: string) => (await searchInventory(owner, { q })).matches.rows.map((r) => r.sku);
    expect(await skus("Royal Blue Silk Saree with Golden Zari Border")).toEqual([silk.sku]);
    expect((await skus("royal blue")).sort()).toEqual([cotton.sku, silk.sku].sort());
    expect(await skus("saree silk")).toEqual([silk.sku]);
    expect(await skus("Cotton saree")).toEqual([cotton.sku]);
    const [row] = (await searchInventory(owner, { q: "zari" })).matches.rows;
    expect(row).toMatchObject({ sku: silk.sku, available: 10, mrp: 450_000 });
  });

  it("returns nothing useful for an unknown value and rejects an empty one", async () => {
    const { owner } = await scenario();
    const result = await searchInventory(owner, { q: "TB9999-123" });
    expect(result).toMatchObject({ piece: null, product: null, pieceOutsideScope: false, matches: { total: 0 } });
    await expect(searchInventory(owner, { q: "   " })).rejects.toThrow();
    // Regex characters are literal text, not patterns.
    expect((await searchInventory(owner, { q: ".*" })).matches.total).toBe(0);
  });

  it("paginates product matches", async () => {
    const { owner, vendor, gd1 } = await scenario();
    for (let i = 0; i < SEARCH_PAGE_SIZE + 2; i++) {
      await receiveStock(owner, { vendorId: vendor.id, locationId: gd1, name: `Paging saree ${i}`, category: "Paging", hsn: "5007", mrp: 100, quantity: 1 });
    }
    const first = await searchInventory(owner, { q: "paging" });
    const second = await searchInventory(owner, { q: "paging", page: 2 });
    expect(first.matches).toMatchObject({ total: SEARCH_PAGE_SIZE + 2, pages: 2, page: 1 });
    expect(first.matches.rows).toHaveLength(SEARCH_PAGE_SIZE);
    expect(second.matches.rows).toHaveLength(2);
  });

  it("keeps other locations' stock hidden and strips cost and vendor for staff", async () => {
    const { manager, salesperson, godown, silk } = await scenario();
    // Shop manager at SH1 holds no TB1000 pieces: the product and piece stay hidden.
    const fromShop = await searchInventory(manager, { q: silk.sku });
    expect(fromShop.product).toBeNull();
    expect(fromShop.matches.total).toBe(0);
    const piece = await searchInventory(manager, { q: `${silk.sku}-001` });
    expect(piece).toMatchObject({ piece: null, pieceOutsideScope: true });
    expect(JSON.stringify(piece)).not.toContain("Godown");
    // Godown staff and salesperson at GD1 see it, but without cost or vendor.
    for (const actor of [godown, salesperson]) {
      const { piece: found, product } = await searchInventory(actor, { q: `${silk.sku}-002` });
      expect(found).toMatchObject({ costPrice: null, vendor: null });
      expect(product).toBeNull();
      expect((await searchInventory(actor, { q: silk.sku })).product?.product.costPrice).toBeNull();
    }
  });

  it("limits a role without product access to piece lookups", async () => {
    const { owner, silk, gd1 } = await scenario();
    const noProducts = await actorWithRole("salesperson", {
      locationIds: [gd1],
      role: { ...(await actorWithRole("salesperson")).role, permissions: ["inventory.view"] },
    });
    const result = await searchInventory(noProducts, { q: silk.sku });
    expect(result).toMatchObject({ product: null, canViewProducts: false, matches: { total: 0 } });
    expect((await searchInventory(noProducts, { q: `${silk.sku}-003` })).piece?.code).toBe(`${silk.sku}-003`);
    expect((await searchInventory(owner, { q: silk.sku })).canViewProducts).toBe(true);
  });

  it("is read-only: items, stock movements and audit rows are unchanged", async () => {
    const { owner, godown, silk } = await scenario();
    const snapshot = async () => ({
      items: await Item.find({}, { code: 1, status: 1, locationId: 1, binId: 1, updatedAt: 1 }).sort({ code: 1 }).lean(),
      movements: await StockMovement.countDocuments(),
      audits: await AuditLog.countDocuments(),
    });
    const before = await snapshot();
    for (const q of [silk.sku, `${silk.sku}-001`, "Royal Blue", "nothing here"]) {
      await searchInventory(owner, { q });
      await searchInventory(godown, { q });
    }
    expect(await snapshot()).toEqual(before);
  });
});
