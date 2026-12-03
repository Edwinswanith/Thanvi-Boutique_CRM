import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import mongoose from "mongoose";
import { AppMeta } from "@/models/AppMeta";
import { Item } from "@/models/Item";
import { Invoice } from "@/models/Invoice";
import { InvoiceSettings } from "@/models/InvoiceSettings";
import { Location } from "@/models/Location";
import { Order } from "@/models/Order";
import { Product } from "@/models/Product";
import { StockCount } from "@/models/StockCount";
import { StockMovement } from "@/models/StockMovement";
import { TaxRule } from "@/models/TaxRule";
import { Transfer } from "@/models/Transfer";
import { User } from "@/models/User";
import { Vendor } from "@/models/Vendor";
import { VendorBill } from "@/models/VendorBill";
import { WebListing } from "@/models/WebListing";
import { connectDb } from "@/lib/db";
import { loadActor } from "@/server/auth/actor";
import type { Actor } from "@/server/actor";
import { seedDemoCatalog } from "@/server/seed/demoCatalog";
import { seedDemoPayables } from "@/server/seed/demoPayables";
import { seedDemoSales } from "@/server/seed/demoSales";
import { runSeed } from "@/server/seed/run";
import { createBinGrid, listBins } from "@/server/services/bins";
import { createInvoice } from "@/server/services/invoices";
import { receiveStock } from "@/server/services/receiving";
import { cancelTestOrder, placeTestOrder } from "@/server/services/shopCheckout";
import { quoteShopOrder } from "@/server/services/shopPricing";
import { stockSummary } from "@/server/services/stock";
import { approveStockCount, getStockCount, saveStockCount, startStockCount } from "@/server/services/stockCounts";
import { createTransfer, dispatchTransfer, getTransfer, receiveTransfer } from "@/server/services/transfers";

/**
 * Fills every CRM section of the MongoDB database in .env.local with removable demo data:
 * stock across godowns/shops/web, shelves, transfers in every state, stock counts, a POS sale,
 * website orders, plus the demo catalog, 90 days of sales and vendor dues. One login per role.
 * Refuses to run unless MONGODB_DB contains "demo" or "test", because it rewrites tax rules.
 */
const READY_KEY = "full-demo-v1";
const demoDir = path.join(process.cwd(), "scripts");
const password = process.env.SEED_DEMO_PASSWORD ?? "";
const accounts = [
  { local: "owner", name: "Demo Owner", roleSlug: "owner", locations: [] },
  { local: "setup", name: "Demo Setup Admin", roleSlug: "super-admin", locations: [] },
  { local: "head", name: "Demo Manager Head", roleSlug: "manager-head", locations: [] },
  { local: "manager", name: "Demo Shop 1 Manager", roleSlug: "manager", locations: ["SH1"] },
  { local: "sales", name: "Demo Salesperson", roleSlug: "salesperson", locations: ["SH1"] },
  { local: "godown1", name: "Demo Godown 1 Receiving", roleSlug: "godown-staff", locations: ["GD1"] },
  { local: "godown2", name: "Demo Godown 2 Distribution", roleSlug: "godown-staff", locations: ["GD2"] },
  { local: "editor", name: "Demo Content Editor", roleSlug: "content-editor", locations: [] },
  { local: "vendor", name: "Demo Vendor", roleSlug: "vendor", locations: [] },
].map((account) => ({ ...account, email: account.local + "@thanvi-demo.test", password }));

async function getActor(local: string): Promise<Actor> {
  const user = await User.findOne({ email: local + "@thanvi-demo.test" }).orFail();
  const actor = await loadActor(String(user._id));
  if (!actor) throw new Error("Missing demo actor " + local);
  return actor;
}

async function shipment(source: Actor, destination: Actor, from: string, to: string, note: string, codes: string[], shelf: string | null, state: "arrived" | "incoming" | "short") {
  const existing = await Transfer.findOne({ fromLocationId: from, toLocationId: to, note }).lean();
  let transfer = existing ? await getTransfer(source, String(existing._id)) : await createTransfer(source, { fromLocationId: from, toLocationId: to, note, direct: true });
  if (transfer.status === "approved") transfer = await dispatchTransfer(source, transfer.id, { codes });
  if (transfer.status === "in_transit" && state !== "incoming") {
    const arrived = state === "short" ? codes.slice(0, 1) : codes;
    transfer = await receiveTransfer(destination, transfer.id, {
      codes: arrived,
      binId: shelf, final: state === "short",
      reason: state === "short" ? "fewer_arrived" : undefined,
      missingCodes: state === "short" ? transfer.items.filter((item) => !item.received && !arrived.includes(item.code)).map((item) => item.code) : [],
    });
  }
  assert.equal(transfer.status, state === "incoming" ? "in_transit" : "received");
  return transfer;
}

async function countCase(counter: Actor, approver: Actor, locationId: string, sku: string, codes: string[], reason: string, post: boolean) {
  const prior = await StockCount.findOne({ locationId, sku, reason }).lean() ??
    await StockCount.findOne({ locationId, sku, status: "open" }).lean();
  const id = prior ? String(prior._id) : (await startStockCount(counter, { locationId, sku })).id;
  let count = await getStockCount(counter, id);
  if (count.status === "open") {
    count = await saveStockCount(counter, id, { codes, reason, version: count.version, finish: true });
    assert.equal(count.status, "review");
  }
  if (post && count.status === "review") {
    await approveStockCount(approver, id);
    count = await getStockCount(approver, id);
  }
  assert.equal(count.status, post ? "completed" : "review");
  return count;
}

async function main() {
  const dbName = process.env.MONGODB_DB ?? "";
  if (!/demo|test/i.test(dbName)) throw new Error(`Refusing to seed "${dbName}": MONGODB_DB must contain "demo" or "test"`);
  if (password.length < 10) throw new Error("Set SEED_DEMO_PASSWORD (10+ characters) in .env.local");
  process.env.ENABLE_TEST_CHECKOUT = "true";
  process.env.RAZORPAY_KEY_ID = "";
  process.env.RAZORPAY_KEY_SECRET = "";
  await connectDb();
  assert.equal(mongoose.connection.name, dbName);

  if (await AppMeta.exists({ key: READY_KEY })) {
    console.log("Full demo data already saved in " + dbName);
    return;
  }

  await runSeed(accounts);
  const locations = new Map((await Location.find().lean()).map((location) => [location.code, String(location._id)]));
  const location = (code: string) => {
    const id = locations.get(code);
    assert(id, "Missing demo location " + code);
    return id;
  };
  for (const account of accounts) {
    await User.updateOne({ email: account.email }, { $set: { locationIds: account.locations.map(location) } });
  }
  const [owner, manager, sales, gd1, gd2] = await Promise.all(["owner", "manager", "sales", "godown1", "godown2"].map(getActor));

  await InvoiceSettings.updateOne({ key: "default" }, { $set: { title: "DEMO TAX INVOICE", pricesIncludeTax: true } });
  await TaxRule.updateMany({ name: { $in: ["Sarees & fabrics", "Readymade garments"] } }, { $set: { active: false } });
  for (let group = 0; group < 2; group++) {
    const name = "18% GST (meeting demo " + (group + 1) + ")";
    const hsnPrefixes = Array.from({ length: 50 }, (_, index) => String(index + group * 50).padStart(2, "0"));
    await TaxRule.updateOne({ name }, { $set: { hsnPrefixes, slabs: [{ upTo: null, rate: 18 }], active: true, status: "draft" } }, { upsert: true });
  }
  const assets = path.join(process.cwd(), "seed-assets", "demo-sarees");
  await seedDemoCatalog(assets);
  await seedDemoSales();
  await seedDemoPayables();

  const vendors = new Map((await Vendor.find({ code: { $in: ["DEMOV1", "DEMOV2", "DEMOV3"] } }).lean()).map((vendor) => [vendor.code, String(vendor._id)]));
  for (const code of ["DEMOV1", "DEMOV2", "DEMOV3"]) assert(vendors.has(code));
  const locationCodes = ["GD1", "GD2", "SH1", "SH2", "SH3", "SH4"] as const;
  const shelves = new Map<string, string[]>();
  for (const code of locationCodes) {
    const locationId = location(code);
    await createBinGrid(owner, { locationId, prefix: "R", racks: 2, shelves: 3, zone: code.startsWith("GD") ? "Stockroom" : "Display" });
    shelves.set(code, (await listBins(owner, locationId)).map((bin) => bin.id));
  }
  const shelf = (code: string) => shelves.get(code)?.[0] ?? null;
  const listings = await WebListing.find({ status: "published", demo: true }).sort({ slug: 1 }).lean();
  const products = new Map((await Product.find({ _id: { $in: listings.map((listing) => listing.productId) } }).lean()).map((product) => [String(product._id), product]));
  type SeedProduct = NonNullable<ReturnType<typeof products.get>>;
  const batches: Array<{ listing: (typeof listings)[number]; product: SeedProduct; codes: string[] }> = [];
  for (const [index, listing] of listings.entries()) {
    const product = products.get(String(listing.productId));
    assert(product, "Demo listing missing product");
    const stored = await Item.find({ productId: product._id }).select("code").sort({ code: 1 }).lean();
    const supplier = listing.collectionKey === "silk" || listing.collectionKey === "pattu" ? "DEMOV1" :
      listing.collectionKey === "cotton" || listing.collectionKey === "kota" ? "DEMOV2" : "DEMOV3";
    const codes = stored.length ? stored.map((item) => item.code) : (await receiveStock(owner, {
      existingSku: product.sku, quantity: 12, vendorId: vendors.get(supplier),
      locationId: location("GD1"), binId: shelves.get("GD1")?.[index % 6],
      costPrice: Math.round(product.mrp * 0.55 / 100), description: "Client demo intake",
    })).codes;
    assert.equal(codes.length, 12, "Unexpected demo receipt quantity for " + product.sku);
    batches.push({ listing, product, codes });
  }
  console.log("Received " + batches.length * 12 + " separately tracked demo pieces.");

  function batch(slug: string) {
    const entry = batches.find((candidate) => candidate.listing.slug === slug);
    assert(entry, "Demo sample listing missing " + slug);
    return entry;
  }
  const silk = batch("pochampally-pattu-cadet-grey");
  const cotton = batch("kota-cotton-forest-green");
  const extra = batches.find((entry) => entry !== silk && entry !== cotton);
  assert(extra);

  await shipment(gd1, gd2, location("GD1"), location("GD2"), "Demo · Distribute incoming vendor stock",
    batches.flatMap((entry) => entry.codes.slice(0, 10)), shelf("GD2"), "arrived");
  await shipment(gd2, owner, location("GD2"), location("WEB"), "Demo · Website stock allocation",
    batches.flatMap((entry) => entry.codes.slice(0, 4)), null, "arrived");

  const shopCodes = ["SH1", "SH2", "SH3", "SH4"] as const;
  for (const [index, shop] of shopCodes.entries()) {
    const planned = batches.flatMap((entry, position) => {
      if (entry === silk) return shop === "SH1" ? entry.codes.slice(4, 7) : [];
      if (entry === cotton) return shop === "SH1" ? entry.codes.slice(4, 6) : [];
      return position % shopCodes.length === index ? entry.codes.slice(4, 5) : [];
    });
    assert(planned.length, "A demonstration shop has no sample stock");
    await shipment(gd2, shop === "SH1" ? manager : owner, location("GD2"), location(shop), "Demo · Opening stock for " + shop, planned, shelf(shop), "arrived");
  }

  const shortage = await shipment(gd2, owner, location("GD2"), location("SH2"), "Demo · One piece short on delivery",
    extra.codes.slice(6, 8), shelf("SH2"), "short");
  assert.equal(shortage.shortCodes.length, 1);
  const incoming = await shipment(gd2, manager, location("GD2"), location("SH1"), "Demo · Cotton delivery awaiting receipt",
    cotton.codes.slice(6, 8), shelf("SH1"), "incoming");
  let request = await Transfer.findOne({ note: "Demo · Shop 1 requests two silk sarees" }).lean();
  if (!request) {
    const created = await createTransfer(manager, {
      fromLocationId: location("GD2"), toLocationId: location("SH1"), note: "Demo · Shop 1 requests two silk sarees",
      lines: [{ sku: silk.product.sku, description: silk.product.name, qty: 2 }],
    });
    request = await Transfer.findById(created.id).orFail().lean();
  }
  assert.equal(request.status, "requested");

  const pendingCount = await countCase(gd1, owner, location("GD1"), silk.product.sku, [silk.codes[10]],
    "One piece was missing from the shelf during the demo count.", false);
  const completedCount = await countCase(gd1, owner, location("GD1"), cotton.product.sku, [cotton.codes[10]],
    "Manager confirmed one piece missing during the demo stock count.", true);

  const soldCode = silk.codes[4];
  let invoice = await Invoice.findOne({ "lines.code": soldCode, status: "closed" }).lean();
  if (!invoice) {
    const created = await createInvoice(sales, {
      locationId: location("SH1"), channel: "store",
      lines: [{ code: soldCode, discount: { type: "percent", value: 10 } }],
      customer: { name: "Ananya (demo)", phone: "0000000000" },
      payment: { mode: "upi", reference: "DEMO-UPI-01" },
    });
    invoice = await Invoice.findById(created.id).orFail().lean();
  }
  assert.equal(invoice.lines[0]?.rate, 18);

  const checkouts = [
    { id: "b4572000-0a10-4000-8000-000000000001", entry: silk, name: "Meera (demo)", method: "dummy", state: "Tamil Nadu", city: "Chennai", postalCode: "600001", cancel: false },
    { id: "b4572000-0a10-4000-8000-000000000002", entry: cotton, name: "Kavya (demo)", method: "cod", state: "Karnataka", city: "Bengaluru", postalCode: "560001", cancel: false },
    { id: "b4572000-0a10-4000-8000-000000000003", entry: extra, name: "Nila (demo)", method: "cod", state: "Tamil Nadu", city: "Chennai", postalCode: "600001", cancel: true },
  ] as const;
  for (const sample of checkouts) {
    if (!(await Order.exists({ _id: sample.id }))) {
      const input = {
        paymentMethod: sample.method, customer: {
          name: sample.name, email: "customer" + sample.id.slice(-1) + "@thanvi-demo.test", phone: "0000000000",
          address: "10 Demo Street", city: sample.city, state: sample.state, postalCode: sample.postalCode,
        },
        lines: [{ slug: sample.entry.listing.slug, quantity: 1, unitPrice: sample.entry.product.mrp }],
      };
      const quote = await quoteShopOrder(input);
      await placeTestOrder({ ...input, requestId: sample.id, expectedTotal: quote.total });
    }
    if (sample.cancel) await cancelTestOrder(owner, sample.id);
  }

  const onlineOnHand = await Item.distinct("productId", { locationId: location("GD2"), status: "available" });
  assert.equal(onlineOnHand.length, listings.length);
  const stock = await stockSummary(owner);
  const history = await StockMovement.find({ code: soldCode }).sort({ createdAt: 1 }).lean();
  assert.deepEqual(history.map((event) => event.type), ["receive", "dispatch", "transfer_receive", "dispatch", "transfer_receive", "sale"]);
  const orders = await Order.find({ test: true }).sort({ number: 1 }).lean();
  assert.equal(orders.length, 3);
  for (const order of orders) {
    const item = await Item.findById(order.lines[0].itemIds[0]).orFail().lean();
    const status = order.fulfilment && ["ready_to_pick", "picking", "packed"].includes(order.fulfilment.stage) ? "reserved" : "sold";
    assert.equal(item.status, order.status === "cancelled" ? "available" : status);
    assert.equal(String(item.locationId), String(order.fulfilment?.locationId ?? order.locationId));
  }

  const manifest = {
    database: dbName,
    webListings: listings.length,
    physicalPieces: await Item.countDocuments(),
    vendorBills: await VendorBill.countDocuments(),
    sampleInvoices: await Invoice.countDocuments(),
    stock: stock.map((row) => ({ location: row.code, available: row.counts.available, incoming: row.counts.in_transit, sold: row.counts.sold, missing: row.counts.missing })),
    product: { title: silk.product.name, slug: silk.listing.slug, availablePOSBarcode: silk.codes[5], soldBarcode: soldCode },
    shopInvoice: { id: String(invoice._id), number: invoice.number, gstRate: invoice.lines[0].rate },
    request: { id: String(request._id), ref: request.ref },
    incoming: { id: incoming.id, ref: incoming.ref },
    shortage: { id: shortage.id, ref: shortage.ref },
    stockCounts: { review: pendingCount.id, posted: completedCount.id },
    orders: orders.map((order) => ({ id: order._id, status: order.status, paymentStatus: order.paymentStatus, fulfilment: order.fulfilment?.stage })),
  };
  await writeFile(path.join(demoDir, "demo-records.json"), JSON.stringify(manifest, null, 2) + "\n");
  await AppMeta.updateOne({ key: READY_KEY }, { $setOnInsert: { key: READY_KEY } }, { upsert: true });
  console.log(JSON.stringify(manifest, null, 2));
}

main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => mongoose.disconnect());
