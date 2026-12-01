import { describe, expect, it } from "vitest";
import { Item } from "@/models/Item";
import { Location } from "@/models/Location";
import { StockMovement } from "@/models/StockMovement";
import { createBinGrid, listBins } from "@/server/services/bins";
import { lookupItem } from "@/server/services/items";
import { getReceiptSummary } from "@/server/services/receipts";
import { receiveStock } from "@/server/services/receiving";
import { createTransfer, dispatchTransfer } from "@/server/services/transfers";
import { createVendor } from "@/server/services/vendors";
import { actorWithRole, setupTestDb } from "../setup/db";

setupTestDb();

async function fixture() {
  const locations = await Location.find({ code: { $in: ["GD1", "GD2", "SH1"] } }).lean();
  const id = (code: string) => String(locations.find((loc) => loc.code === code)!._id);
  const owner = await actorWithRole("owner");
  const receiver = await actorWithRole("godown-staff", { locationIds: [id("GD1")], name: "Godown 1 Staff" });
  const stranger = await actorWithRole("godown-staff", { locationIds: [id("SH1")] });
  const vendor = await createVendor(owner, { name: "Chettinad Cotton House" });
  await createBinGrid(receiver, { locationId: id("GD1"), racks: 1, shelves: 1 });
  const [bin] = await listBins(receiver, id("GD1"));
  const receive = (input: object) => receiveStock(receiver, { vendorId: vendor.id, locationId: id("GD1"), ...input });
  const ledger = () => Promise.all([Item.countDocuments(), StockMovement.countDocuments()]);
  return { owner, receiver, stranger, vendor, bin, id, receive, ledger };
}

const NEW_PRODUCT = {
  name: "Royal Blue Silk Saree with Golden Zari Border", category: "Silk Sarees", hsn: "5007", mrp: 4500,
  color: "Royal Blue", fabric: "Silk", quantity: 10, photoIds: ["507f1f77bcf86cd799439011"],
};

describe("goods receipt confirmation", () => {
  it("reads a new product's receipt back from the saved records", async () => {
    const { receiver, bin, receive, id } = await fixture();
    const result = await receive({ ...NEW_PRODUCT, binId: bin.id });
    const summary = await getReceiptSummary(receiver, result.receiptRef.toLowerCase());
    expect(summary).toMatchObject({
      receiptRef: result.receiptRef, receivedBy: "Godown 1 Staff", restock: false,
      product: { sku: result.sku, name: NEW_PRODUCT.name, category: "Silk Sarees", color: "Royal Blue", fabric: "Silk", mrp: 450_000, photoId: NEW_PRODUCT.photoIds[0] },
      vendor: { name: "Chettinad Cotton House" }, location: { id: id("GD1"), name: "Godown 1" }, binCodes: [bin.code],
    });
    expect(summary.codes).toEqual(result.codes);
    expect(summary.codes).toHaveLength(10);
    expect(Date.parse(summary.receivedAt)).not.toBeNaN();
  });

  it("covers a restock with only that receipt's new codes", async () => {
    const { receiver, receive } = await fixture();
    const first = await receive({ ...NEW_PRODUCT, photoIds: [], quantity: 3 });
    const restock = await receive({ existingSku: first.sku, quantity: 2 });
    const summary = await getReceiptSummary(receiver, restock.receiptRef);
    expect(summary).toMatchObject({ restock: true, product: { sku: first.sku, name: NEW_PRODUCT.name, photoId: null }, binCodes: [] });
    expect(summary.codes).toEqual([`${first.sku}-004`, `${first.sku}-005`]);
    expect((await getReceiptSummary(receiver, first.receiptRef)).codes).toEqual(first.codes);
  });

  it("is read-only, still describes the receipt after pieces move, and is location scoped", async () => {
    const { receiver, stranger, owner, receive, ledger, id } = await fixture();
    const result = await receive({ ...NEW_PRODUCT, photoIds: [], quantity: 2 });
    const before = await ledger();
    await getReceiptSummary(receiver, result.receiptRef);
    // Printing reads each existing piece; it never creates codes or stock.
    for (const code of result.codes) await lookupItem(receiver, code);
    expect(await ledger()).toEqual(before);

    const transfer = await createTransfer(owner, { fromLocationId: id("GD1"), toLocationId: id("GD2"), direct: true });
    await dispatchTransfer(owner, transfer.id, { codes: [result.codes[0]] });
    expect(await getReceiptSummary(owner, result.receiptRef)).toMatchObject({ location: { name: "Godown 1" }, codes: result.codes });

    await expect(getReceiptSummary(stranger, result.receiptRef)).rejects.toMatchObject({ status: 404 });
    await expect(getReceiptSummary(receiver, "GRN-99999")).rejects.toMatchObject({ status: 404 });
    await expect(getReceiptSummary(receiver, "bad ref!")).rejects.toThrow("Invalid receipt reference");
  });
});
