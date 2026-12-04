import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { DEFAULT_NUMBERING, type NumberingPolicy } from "@/lib/skuNumbering";
import { Item } from "@/models/Item";
import { Location } from "@/models/Location";
import { NumberSeries } from "@/models/NumberSeries";
import { Product } from "@/models/Product";
import { StockMovement } from "@/models/StockMovement";
import { Vendor } from "@/models/Vendor";
import { WebListing } from "@/models/WebListing";
import { listCatalog } from "@/server/services/catalog";
import { searchInventory } from "@/server/services/inventorySearch";
import { createInvoice } from "@/server/services/invoices";
import { getInvoice } from "@/server/services/invoiceLifecycle";
import { itemHistory } from "@/server/services/items";
import { planReprint, printableLabels, recordReprint } from "@/server/services/labelReprints";
import { updateSeries } from "@/server/services/numberSeries";
import { updateOnlineFulfilment } from "@/server/services/orderFulfilment";
import { getReceiptSummary } from "@/server/services/receipts";
import { previewReceiptNumbering, receiveStock } from "@/server/services/receiving";
import { placeTestOrder } from "@/server/services/shopCheckout";
import { getPublishedBySlug } from "@/server/services/storefront";
import { getStockCount, startStockCount, validateStockCountScan } from "@/server/services/stockCounts";
import { approveTransfer, createTransfer, dispatchTransfer, receiveTransfer } from "@/server/services/transfers";
import { actorWithRole, setupTestDb } from "../setup/db";

setupTestDb();

const customPolicy = { ...DEFAULT_NUMBERING, allowCustomSku: true, allowManual: true } as const;
const custom = (sku: string) => ({ method: "custom-sku", sku });
const manual = (sku: string, codes: string[]) => ({ method: "manual", sku, codes });

async function fixtures() {
  const [gd1, gd2, store, vendor, owner, setup] = await Promise.all([
    Location.findOne({ code: "GD1" }).orFail(), Location.findOne({ code: "GD2" }).orFail(), Location.findOne({ code: "SH1" }).orFail(),
    Vendor.create({ code: "QC1", name: "Numbering vendor" }), actorWithRole("owner"), actorWithRole("super-admin"),
  ]);
  const receiver = await actorWithRole("godown-staff", { locationIds: [gd1.id] });
  const worker = await actorWithRole("godown-staff", { locationIds: [gd2.id] });
  const base = { locationId: gd1.id, vendorId: vendor.id, name: "Numbering test silk", category: "Saree", hsn: "5007", mrp: 1200, quantity: 1 };
  const preferences = async (inventoryNumbering: NumberingPolicy) => {
    const series = await NumberSeries.findOne({ key: "sku" }).orFail();
    return updateSeries(owner, "sku", { prefix: series.prefix, next: series.next, padding: series.padding, expectedNext: series.next, inventoryNumbering });
  };
  return { gd1, gd2, store, owner, setup, receiver, worker, base, preferences };
}

it("previews automatic codes without consuming them and allocates unique SKUs on concurrent receipt", async () => {
  const { receiver, base } = await fixtures();
  const preview = await previewReceiptNumbering(receiver, base);
  expect(preview).toEqual({ sku: "TB1000", codes: ["TB1000-001"] });
  expect(await Product.countDocuments()).toBe(0);
  expect(await NumberSeries.findOne({ key: "sku" }).lean()).toMatchObject({ next: 1000 });
  const receipts = await Promise.all([receiveStock(receiver, base), receiveStock(receiver, base)]);
  expect(receipts.map(r => r.sku).sort()).toEqual(["TB1000", "TB1001"]);
  expect(receipts.flatMap(r => r.codes).sort()).toEqual(["TB1000-001", "TB1001-001"]);
});

it("retains the product format and sequence after the Owner changes defaults", async () => {
  const { owner, receiver, base, preferences } = await fixtures();
  await preferences(customPolicy);
  const receipt = await receiveStock(receiver, { ...base, quantity: 2, numbering: {
    ...custom(" silk-blue-101 "), piece: { order: "sku-first", separator: ".", digits: 4, start: 7 },
  } });
  expect(receipt).toMatchObject({ sku: "SILK-BLUE-101", codes: ["SILK-BLUE-101.0007", "SILK-BLUE-101.0008"] });
  await Item.updateOne({ code: receipt.codes[1] }, { $set: { status: "sold" } });
  await preferences({ ...customPolicy, skuSeparator: "/", piece: { order: "sequence-first", separator: "+", digits: 2, start: 5 } });
  const restock = await receiveStock(receiver, { ...base, name: undefined, existingSku: "silk-blue-101" });
  expect(restock).toMatchObject({ productId: receipt.productId, sku: receipt.sku, codes: ["SILK-BLUE-101.0009"] });
  expect(await receiveStock(owner, base)).toMatchObject({ sku: "TB/1000", codes: ["05+TB/1000"] });
  expect(await Item.findOne({ code: receipt.codes[1] }).lean()).toMatchObject({ status: "sold" });
  expect(await Product.findById(receipt.productId).lean()).toMatchObject({ pieceNumbering: { next: 10, digits: 4, separator: "." } });
});

it("restocks legacy products concurrently beyond historical and sold pieces", async () => {
  const { receiver, base } = await fixtures();
  const saved = await receiveStock(receiver, base);
  const piece = await Item.findOne({ code: saved.codes[0] }).orFail();
  await Product.updateOne({ _id: saved.productId }, { $unset: { pieceNumbering: 1 } });
  await Item.updateOne({ _id: piece.id }, { $set: { status: "sold" } });
  await StockMovement.create({ itemId: piece.id, code: "TB1000-014", type: "sale" });
  const input = { ...base, existingSku: saved.sku };
  const received = await Promise.all([receiveStock(receiver, input), receiveStock(receiver, input)]);
  expect(received.flatMap(receipt => receipt.codes).sort()).toEqual(["TB1000-015", "TB1000-016"]);
  expect(await Product.findById(saved.productId).lean()).toMatchObject({ sku: saved.sku, pieceNumbering: { next: 17 } });
});

it("stores shared supplier refs separately and advances across manual or globally occupied sequences", async () => {
  const { receiver, base, preferences } = await fixtures();
  await preferences(customPolicy);
  const first = await receiveStock(receiver, { ...base, numbering: custom("GAP") });
  const second = await receiveStock(receiver, { ...base, quantity: 2, numbering: manual("DIFFERENT", ["*gap-002*", "SUP/25%001"]), supplierReference: "8900012345678" });
  expect(second.codes).toEqual(["GAP-002", "SUP/25%001"]);
  expect(await getReceiptSummary(receiver, second.receiptRef)).toMatchObject({ supplierReference: "8900012345678", codes: second.codes });
  expect(await Item.countDocuments({ supplierReference: "8900012345678" })).toBe(2);
  const restock = { ...base, existingSku: first.sku };
  expect(await receiveStock(receiver, restock)).toMatchObject({ codes: ["GAP-003"] });
  await receiveStock(receiver, { ...restock, numbering: { method: "manual", codes: ["GAP-009"] } });
  expect(await receiveStock(receiver, restock)).toMatchObject({ codes: ["GAP-010"] });
});

it("rejects ambiguous IDs, invalid lengths and characters, batch duplicates and quantity mismatches without saving", async () => {
  const { receiver, base, preferences } = await fixtures();
  await preferences(customPolicy);
  await receiveStock(receiver, { ...base, numbering: manual("CUSTOM", ["PREPRINTED"]) });
  await expect(receiveStock(receiver, { ...base, numbering: custom(" custom ") })).rejects.toMatchObject({ status: 409 });
  await expect(receiveStock(receiver, { ...base, numbering: custom("preprinted") })).rejects.toMatchObject({ status: 409 });
  for (const code of ["*custom*", "PREPRINTED", "ANOTHER"]) {
    await expect(receiveStock(receiver, { ...base, numbering: manual("ANOTHER", [code]) })).rejects.toMatchObject({ status: 409 });
  }
  await expect(receiveStock(receiver, { ...base, quantity: 2, numbering: manual("NEW", ["REP", "*rep*"]) })).rejects.toMatchObject({ status: 422 });
  await expect(receiveStock(receiver, { ...base, quantity: 2, numbering: manual("NEW", ["SINGLE"]) })).rejects.toMatchObject({ status: 422 });
  await expect(receiveStock(receiver, { ...base, numbering: manual("NEW", ["BAD_001"]) })).rejects.toThrow("Code 39");
  for (const code of [".", ".."]) {
    await expect(receiveStock(receiver, { ...base, numbering: manual("NEW", [code]) })).rejects.toThrow("one or two periods");
  }
  await expect(receiveStock(receiver, { ...base, numbering: manual("NEW", ["X".repeat(41)]) })).rejects.toThrow();
  expect(await Product.countDocuments()).toBe(1);
  expect(await StockMovement.countDocuments()).toBe(1);
  expect(await NumberSeries.findOne({ key: "receipt" }).lean()).toMatchObject({ next: 2 });
});

it("applies policy and location checks to preview and submit, including when the form is stale", async () => {
  const { setup, receiver, worker, base, preferences } = await fixtures();
  const input = { ...base, numbering: manual("MANUAL", ["UNIQUE"]) };
  await expect(previewReceiptNumbering(receiver, input)).rejects.toMatchObject({ status: 403 });
  await expect(updateSeries(setup, "sku", { prefix: "TB", next: 1000, padding: 4, inventoryNumbering: customPolicy })).rejects.toMatchObject({ status: 403 });
  await preferences({ ...customPolicy, allowManual: false });
  await expect(receiveStock(receiver, input)).rejects.toMatchObject({ status: 403 });
  await preferences(customPolicy);
  await expect(previewReceiptNumbering(worker, input)).rejects.toMatchObject({ status: 403 });
  await expect(previewReceiptNumbering(receiver, input)).resolves.toMatchObject({ codes: ["UNIQUE"] });
  await preferences(DEFAULT_NUMBERING);
  await expect(receiveStock(receiver, input)).rejects.toMatchObject({ status: 403 });
  expect(await Product.countDocuments()).toBe(0);
});

it("allows exactly one concurrent registration across matching SKU and barcode namespaces", async () => {
  const { receiver, base, preferences } = await fixtures();
  await preferences(customPolicy);
  const payloads = [manual("ONE-SKU", ["MATCH"]), custom("MATCH")];
  await Promise.all(payloads.map(numbering => previewReceiptNumbering(receiver, { ...base, numbering })));
  const attempts = await Promise.allSettled(payloads.map(numbering => receiveStock(receiver, { ...base, numbering })));
  expect(attempts.filter(attempt => attempt.status === "fulfilled")).toHaveLength(1);
  expect(attempts.find(attempt => attempt.status === "rejected")).toMatchObject({ reason: { status: 409 } });
  expect(await Item.countDocuments()).toBe(1);
  expect(await Product.countDocuments()).toBe(1);
});

it("uses the original custom codes in lookup, labels, G2 catalog, online shipment, shop count and POS history", async () => {
  const { owner, receiver, worker, gd1, gd2, store, preferences, base } = await fixtures();
  await preferences(customPolicy);
  const received = await receiveStock(receiver, { ...base, quantity: 2, numbering: manual("FLOW/SILK", ["TAG/25%001", "TAG/25%002"]) });
  const [onlineCode, shopCode] = received.codes;
  expect(await searchInventory(owner, { q: `*${onlineCode.toLowerCase()}*` })).toMatchObject({ piece: { code: onlineCode, sku: received.sku } });
  expect(await searchInventory(owner, { q: received.sku })).toMatchObject({ product: { product: { sku: received.sku } } });
  expect(await planReprint(receiver, { receiptRef: received.receiptRef })).toMatchObject({ printable: received.codes });
  const print = await recordReprint(receiver, { source: "receipt", receiptRef: received.receiptRef, codes: received.codes });
  expect(await printableLabels(receiver, print.codes)).toMatchObject({ items: [{ code: onlineCode }, { code: shopCode }] });

  const transfer = await createTransfer(receiver, { fromLocationId: gd1.id, toLocationId: gd2.id, direct: true });
  await dispatchTransfer(receiver, transfer.id, { codes: received.codes });
  await receiveTransfer(worker, transfer.id, { codes: received.codes });
  const editor = await actorWithRole("content-editor");
  expect(await listCatalog(editor, { q: received.sku })).toMatchObject({ rows: [expect.objectContaining({ sku: received.sku, availableQuantity: 2 })] });
  await WebListing.create({ productId: received.productId, slug: "numbering-test-silk", title: base.name, status: "published" });
  expect(await getPublishedBySlug("numbering-test-silk")).toMatchObject({ availableQuantity: 2 });
  const requestId = randomUUID();
  await placeTestOrder({ requestId, paymentMethod: "dummy", lines: [{ slug: "numbering-test-silk", quantity: 1, unitPrice: 120000 }],
    customer: { name: "QA customer", email: "qa@example.test", phone: "9000000000", address: "1 Test Street", city: "Chennai", state: "Tamil Nadu", postalCode: "600001" } });
  await updateOnlineFulfilment(worker, requestId, { action: "scan", code: `*${onlineCode}*` });
  await updateOnlineFulfilment(worker, requestId, { action: "pack" });
  await updateOnlineFulfilment(worker, requestId, { action: "dispatch", courier: "Test courier", tracking: "SKU-001" });
  await updateOnlineFulfilment(worker, requestId, { action: "deliver" });
  expect(await getPublishedBySlug("numbering-test-silk")).toMatchObject({ availableQuantity: 1 });

  const shop = await actorWithRole("manager", { locationIds: [store.id] });
  const request = await createTransfer(shop, { fromLocationId: gd2.id, toLocationId: store.id, lines: [{ sku: received.sku, qty: 1 }] });
  await approveTransfer(owner, request.id);
  await dispatchTransfer(worker, request.id, { codes: [shopCode] });
  await receiveTransfer(shop, request.id, { codes: [shopCode] });
  const count = await startStockCount(shop, { locationId: store.id, sku: received.sku });
  const { version } = await getStockCount(shop, count.id);
  expect(await validateStockCountScan(shop, count.id, { code: `*${shopCode}*`, version })).toMatchObject({ kind: "counted" });
  const invoice = await createInvoice(shop, { locationId: store.id, lines: [{ code: shopCode.toLowerCase() }], payment: { mode: "cash" } });
  expect(await getInvoice(owner, invoice.id)).toMatchObject({ lines: [expect.objectContaining({ code: shopCode, sku: received.sku })] });
  expect((await itemHistory(owner, shopCode)).map(event => event.type)).toEqual(expect.arrayContaining(["receive", "dispatch", "transfer_receive", "sale"]));
  expect(await Item.countDocuments({ code: { $in: received.codes }, status: "sold", productId: received.productId })).toBe(2);
});
