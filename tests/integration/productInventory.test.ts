import mongoose from "mongoose";
import { describe, expect, it } from "vitest";
import { AuditLog } from "@/models/AuditLog";
import { Item } from "@/models/Item";
import { Location } from "@/models/Location";
import { Product } from "@/models/Product";
import { StockMovement } from "@/models/StockMovement";
import { createBinGrid, listBins } from "@/server/services/bins";
import { getListingEditor, listCatalog } from "@/server/services/catalog";
import { readPhoto } from "@/server/services/files";
import { lookupItem } from "@/server/services/items";
import { planReprint, printableLabelCodes, recordReprint } from "@/server/services/labelReprints";
import { listProductMovements, listProductReceipts } from "@/server/services/productHistory";
import { addMissingProductPhoto, getProductInventory, listProductPieces, PIECES_PER_PAGE } from "@/server/services/productInventory";
import { getReceiptSummary } from "@/server/services/receipts";
import { receiveStock } from "@/server/services/receiving";
import { listProductPage } from "@/server/services/stock";
import { describeIncomingProducts } from "@/server/services/transferReceiving";
import { createTransfer, dispatchTransfer, receiveTransfer } from "@/server/services/transfers";
import { createVendor } from "@/server/services/vendors";
import { actorWithRole, setupTestDb } from "../setup/db";

setupTestDb();

const photoBytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aAAAASUVORK5CYII=", "base64");
const testPhoto = () => new File([new Uint8Array(photoBytes)], "saree.png", { type: "image/png" });

/** One SKU received twice (two vendors) at Godown 1, one piece in transit to Shop 1, one sold. */
async function fixture(first = 3) {
  const locations = await Location.find({ code: { $in: ["GD1", "SH1", "SH2"] } }).lean();
  const id = (code: string) => String(locations.find((loc) => loc.code === code)!._id);
  const [owner, head, receiver, stranger, sales] = await Promise.all([
    actorWithRole("owner"), actorWithRole("manager-head"),
    actorWithRole("godown-staff", { locationIds: [id("GD1")], name: "Godown 1 Staff" }),
    actorWithRole("godown-staff", { locationIds: [id("SH2")] }),
    actorWithRole("salesperson", { locationIds: [id("GD1")] }),
  ]);
  const [weaver, mill] = [await createVendor(owner, { name: "Chettinad Cotton House" }), await createVendor(owner, { name: "Kanchi Mill" })];
  await createBinGrid(receiver, { locationId: id("GD1"), racks: 2, shelves: 2 });
  const bins = await listBins(receiver, id("GD1"));
  const original = await receiveStock(receiver, {
    vendorId: weaver.id, locationId: id("GD1"), binId: bins[0].id, name: "Royal Blue Silk Saree", category: "Silk Sarees",
    hsn: "5007", mrp: 4500, costPrice: null, quantity: first, color: "Royal Blue", fabric: "Silk",
  });
  const restock = await receiveStock(receiver, { vendorId: mill.id, locationId: id("GD1"), binId: bins[1].id, existingSku: original.sku, quantity: 2 });
  const transfer = await createTransfer(owner, { fromLocationId: id("GD1"), toLocationId: id("SH1"), direct: true });
  await dispatchTransfer(owner, transfer.id, { codes: [original.codes[0]] });
  // A sale is out of scope here; mark one piece sold directly to cover the status.
  await Item.updateOne({ code: original.codes[1] }, { $set: { status: "sold" } });
  const productId = original.productId;
  const snapshot = () => Promise.all([Item.countDocuments(), StockMovement.countDocuments(), Item.countDocuments({ locationId: id("GD1"), status: "available" })]);
  return { owner, head, receiver, stranger, sales, original, restock, transfer, productId, bins, id, snapshot };
}

describe("product inventory workspace", () => {
  it("summarises a product's pieces by status, location and bin within the actor's scope", async () => {
    const { owner, receiver, original, productId, bins } = await fixture();
    const company = await getProductInventory(owner, productId);
    expect(company.product).toMatchObject({ sku: original.sku, name: "Royal Blue Silk Saree", category: "Silk Sarees", color: "Royal Blue", fabric: "Silk", mrp: 450_000 });
    expect(company.scope.kind).toBe("company");
    expect(company.totals).toMatchObject({ available: 3, in_transit: 1, sold: 1, reserved: 0 });
    expect(company.locations.map((l) => [l.name, l.counts.available])).toEqual(expect.arrayContaining([["Godown 1", 3], ["Shop 1", 0]]));

    const scoped = await getProductInventory(receiver, productId);
    expect(scoped.scope).toEqual({ kind: "assigned", locations: ["Godown 1"] });
    expect(scoped.totals).toMatchObject({ available: 3, in_transit: 0, sold: 1 });
    expect(scoped.locations).toEqual([expect.objectContaining({ name: "Godown 1", bins: [{ code: bins[0].code, pieces: 1 }, { code: bins[1].code, pieces: 2 }] })]);
    expect(scoped.product.costPrice).toBeNull();
  });

  it("rejects products and receipts outside the actor's locations", async () => {
    const { stranger, productId } = await fixture();
    await expect(getProductInventory(stranger, productId)).rejects.toMatchObject({ status: 404 });
    await expect(listProductPieces(stranger, productId, {})).rejects.toMatchObject({ status: 404 });
    await expect(listProductReceipts(stranger, productId)).rejects.toMatchObject({ status: 404 });
    await expect(getProductInventory(stranger, "not-an-id")).rejects.toThrow("Unknown product");
  });

  it("lists, filters and pages individual pieces", async () => {
    const { owner, receiver, original, restock, productId, bins, id } = await fixture(PIECES_PER_PAGE + 3);
    const all = await listProductPieces(owner, productId, {});
    expect(all).toMatchObject({ total: PIECES_PER_PAGE + 5, pages: 2 });
    expect(all.rows).toHaveLength(PIECES_PER_PAGE);
    expect(all.rows[0]).toMatchObject({ code: original.codes[0], status: "in_transit", location: { name: "Shop 1" }, receiptRef: original.receiptRef, reprintable: false });
    expect(all.rows[1]).toMatchObject({ status: "sold", reprintable: false });
    expect(all.rows[2]).toMatchObject({ code: original.codes[2], status: "available", bin: bins[0].code, location: { name: "Godown 1" }, reprintable: true });
    expect((await listProductPieces(owner, productId, { page: "2" })).rows.map((r) => r.code)).toEqual(expect.arrayContaining(restock.codes));
    expect(all.reprintableTotal).toBe(PIECES_PER_PAGE + 3);

    expect((await listProductPieces(owner, productId, { q: original.codes[2].toLowerCase() })).rows.map((r) => r.code)).toEqual([original.codes[2]]);
    expect((await listProductPieces(owner, productId, { status: "sold" })).total).toBe(1);
    expect((await listProductPieces(owner, productId, { bin: bins[1].code })).rows.map((r) => r.code)).toEqual(restock.codes);
    expect((await listProductPieces(receiver, productId, { location: id("SH1") })).total).toBe(0);
    expect((await listProductPieces(receiver, productId, {})).options.locations).toEqual([{ id: id("GD1"), name: "Godown 1" }]);
  });

  it("lists every receipt of a restocked SKU with its own vendor, quantity and printable pieces", async () => {
    const { receiver, sales, original, restock, productId } = await fixture();
    const receipts = await listProductReceipts(receiver, productId);
    expect(receipts).toEqual([
      expect.objectContaining({ receiptRef: restock.receiptRef, vendor: "Kanchi Mill", quantity: 2, location: "Godown 1", receivedBy: "Godown 1 Staff", reprintable: 2 }),
      expect.objectContaining({ receiptRef: original.receiptRef, vendor: "Chettinad Cotton House", quantity: 3, reprintable: 1 }),
    ]);
    expect((await listProductReceipts(sales, productId)).map((r) => r.reprintable)).toEqual([0, 0]);
  });

  it("groups stock movements per operation within the actor's locations", async () => {
    const { owner, stranger, original, restock, transfer, productId } = await fixture();
    const { rows } = await listProductMovements(owner, productId, 1);
    expect(rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: "Vendor receiving", quantity: 3, reference: original.receiptRef, to: "Godown 1", href: `/admin/inventory/receipts/${original.receiptRef}` }),
      expect.objectContaining({ label: "Vendor receiving", quantity: 2, reference: restock.receiptRef }),
      expect.objectContaining({ label: "Transfer dispatched", quantity: 1, from: "Godown 1", to: "Shop 1", reference: transfer.ref, href: `/admin/transfers/${transfer.id}` }),
    ]));
    await expect(listProductMovements(stranger, productId, 1)).rejects.toMatchObject({ status: 404 });
  });
});

describe("adding a missing product photo", () => {
  it("stores one photo for the received SKU and lets a new listing use it", async () => {
    const { receiver, original, productId, snapshot } = await fixture();
    const editor = await actorWithRole("content-editor");
    const before = await snapshot();
    const pieces = await Item.find({ productId }).sort({ code: 1 }).lean();
    expect((await getProductInventory(receiver, productId)).canAddPhoto).toBe(true);
    await expect(addMissingProductPhoto(receiver, productId, new File(["wrong content"], "invalid.png", { type: "image/png" })))
      .rejects.toMatchObject({ status: 415 });
    const uploads = await Promise.allSettled([
      addMissingProductPhoto(receiver, productId, testPhoto()),
      addMissingProductPhoto(receiver, productId, testPhoto()),
    ]);
    const saved = uploads.flatMap((upload) => upload.status === "fulfilled" ? [upload.value] : []);
    expect(saved).toHaveLength(1);
    expect(uploads).toContainEqual(expect.objectContaining({ status: "rejected", reason: expect.objectContaining({ status: 409 }) }));
    const { id } = saved[0];

    const after = await getProductInventory(receiver, productId);
    expect(after).toMatchObject({ canAddPhoto: false, product: { sku: original.sku, photoIds: [id] } });
    const file = await readPhoto(id);
    expect(file.contentType).toBe("image/png");
    expect(Buffer.from(await new Response(file.stream).arrayBuffer())).toEqual(photoBytes);
    expect(await mongoose.connection.db!.collection("uploads.files").countDocuments()).toBe(1);
    expect(await AuditLog.findOne({ action: "product.photo.add" }).lean()).toMatchObject({ entityId: productId, after: { photoId: id } });
    expect(await getListingEditor(editor, productId)).toMatchObject({ status: "unlisted", content: { photoIds: [id] } });
    expect(await snapshot()).toEqual(before);
    expect(await Item.find({ productId }).sort({ code: 1 }).lean()).toEqual(pieces);
  });

  it("checks location and edit access before uploading", async () => {
    const { receiver, sales, productId, stranger } = await fixture();
    const gd2 = await Location.findOne({ code: "GD2" }).orFail();
    const distributor = await actorWithRole("godown-staff", { locationIds: [gd2.id] });
    expect((await getProductInventory(sales, productId)).canAddPhoto).toBe(false);
    for (const employee of [distributor, sales, stranger, await actorWithRole("content-editor")]) {
      await expect(addMissingProductPhoto(employee, productId, testPhoto())).rejects.toMatchObject({ status: 403 });
    }
    expect(await mongoose.connection.db!.collection("uploads.files").countDocuments()).toBe(0);
    expect((await getProductInventory(receiver, productId)).product.photoIds).toEqual([]);
  });

  it("lets the destination godown add a shared stock photo once the piece is received", async () => {
    const { owner, receiver, original, productId, id } = await fixture();
    const gd2 = await Location.findOne({ code: "GD2" }).orFail();
    const employee = await actorWithRole("godown-staff", { locationIds: [gd2.id] });
    const distributor = {
      ...employee,
      role: { ...employee.role, permissions: employee.role.permissions.filter((permission) => permission !== "inventory.create") },
    };
    const editor = await actorWithRole("content-editor");
    const transfer = await createTransfer(owner, { fromLocationId: id("GD1"), toLocationId: gd2.id, direct: true });
    const code = original.codes[2];
    await dispatchTransfer(owner, transfer.id, { codes: [code] });
    expect((await getProductInventory(distributor, productId)).canAddPhoto).toBe(false);
    await expect(addMissingProductPhoto(distributor, productId, testPhoto())).rejects.toMatchObject({ status: 403 });

    const received = await receiveTransfer(distributor, transfer.id, { codes: [code] });
    expect((await getProductInventory(distributor, productId)).canAddPhoto).toBe(true);
    const { id: photoId } = await addMissingProductPhoto(distributor, productId, testPhoto());

    const [stock, scanned, receipt, arrivals, catalog, listing] = await Promise.all([
      listProductPage(distributor, original.sku, 1, { availableAt: gd2.id }),
      lookupItem(distributor, code),
      getReceiptSummary(receiver, original.receiptRef),
      describeIncomingProducts(received),
      listCatalog(editor, { q: original.sku }),
      getListingEditor(editor, productId),
    ]);
    expect(stock.rows).toMatchObject([{ sku: original.sku, photoId, available: 1 }]);
    expect(scanned).toMatchObject({ code, status: "available", photoIds: [photoId] });
    expect(receipt.product.photoId).toBe(photoId);
    expect(arrivals).toMatchObject([{ sku: original.sku, photoId, codes: [code] }]);
    expect(catalog.rows).toMatchObject([{ sku: original.sku, coverPhotoId: photoId }]);
    expect(listing).toMatchObject({ status: "unlisted", content: { photoIds: [photoId] } });
  });
});

describe("barcode label reprinting", () => {
  it("previews and records reprints of original codes without changing stock", async () => {
    const { receiver, original, restock, snapshot } = await fixture();
    const before = await snapshot();
    const plan = await planReprint(receiver, { codes: [original.codes[2], original.codes[1], original.codes[0], "NOPE-001"] });
    expect(plan.printable).toEqual([original.codes[2]]);
    expect(plan.blocked).toEqual([
      { code: original.codes[1], reason: "Sold pieces are with the customer." },
      { code: original.codes[0], reason: "At Shop 1, outside your locations." },
      { code: "NOPE-001", reason: "No piece with this barcode." },
    ]);
    await expect(recordReprint(receiver, { codes: [original.codes[1]], source: "piece" })).rejects.toMatchObject({ status: 422 });

    const done = await recordReprint(receiver, { codes: [restock.codes[0], restock.codes[1], restock.codes[0]], source: "selection" });
    expect(done.codes).toEqual(restock.codes);
    expect(decodeURIComponent(done.href)).toBe(`/admin/inventory/labels?codes=${restock.codes.join(",")}`);
    expect(await AuditLog.findOne({ action: "labels.reprint" }).lean()).toMatchObject({
      actorName: "Godown 1 Staff", after: { source: "selection", count: 2, codes: restock.codes },
    });
    expect(await snapshot()).toEqual(before);
    expect(await Product.countDocuments()).toBe(1);
  });

  it("reprints only a receipt's printable pieces and enforces role and location", async () => {
    const { receiver, stranger, sales, original, restock } = await fixture();
    const plan = await planReprint(receiver, { receiptRef: original.receiptRef.toLowerCase() });
    expect(plan).toMatchObject({ receiptRef: original.receiptRef, printable: [original.codes[2]] });
    expect(plan.blocked).toEqual(expect.arrayContaining([expect.objectContaining({ code: original.codes[1] }), { code: "", reason: "1 piece(s) are now at locations outside yours." }]));
    await expect(recordReprint(receiver, { codes: restock.codes, source: "receipt", receiptRef: original.receiptRef })).rejects.toMatchObject({ status: 422 });
    await expect(recordReprint(receiver, { codes: [original.codes[2]], source: "receipt", receiptRef: original.receiptRef })).resolves.toMatchObject({ codes: [original.codes[2]] });

    await expect(planReprint(stranger, { receiptRef: original.receiptRef })).rejects.toMatchObject({ status: 404 });
    await expect(planReprint(sales, { codes: restock.codes })).rejects.toMatchObject({ status: 403 });
    await expect(recordReprint(sales, { codes: restock.codes, source: "selection" })).rejects.toMatchObject({ status: 403 });
    expect(await printableLabelCodes(sales, restock.codes)).toEqual({ printable: [], skipped: 2 });
    expect(await printableLabelCodes(receiver, [...restock.codes, original.codes[1]])).toEqual({ printable: restock.codes, skipped: 1 });
  });
});
