/* eslint-disable @typescript-eslint/no-require-imports */
const { ObjectId } = require("mongoose").mongo;

const taggedSku = (n) => "PERF-" + String(n).padStart(5, "0");
const pieceCode = (sku, j) => sku + "-" + String(j).padStart(3, "0");

async function loadReferences(db) {
  const locations = Object.fromEntries((await db.collection("locations").find().toArray()).map((l) => [l.code, l._id]));
  const vendor = await db.collection("vendors").findOne({ code: "DEMOV1" });
  const listing = await db.collection("weblistings").findOne({ slug: "pochampally-pattu-cadet-grey" });
  if (!vendor || !listing || !locations.WEB) throw new Error("Benchmark fixtures require the E2E seed");
  await db.collection("users").updateOne({ email: "e2e-vendor@thanvi.test" }, { $set: { vendorId: vendor._id } });
  return { locations, vendor, listing, first: null, batch: 0 };
}

async function addScale(db, refs, start, end) {
  const { locations, vendor } = refs;
  const positions = [locations.GD1, locations.GD2, locations.SH1, locations.SH2, locations.WEB];
  const stamp = new Date();
  for (let offset = start; offset < end; offset += 500) {
    const products = [];
    const pieces = [];
    for (let i = offset + 1; i <= Math.min(offset + 500, end); i++) {
      const _id = new ObjectId();
      const sku = taggedSku(i);
      const name = i === 1 || i % 200 === 0 ? "Needle Cotton " + i : "Performance Cotton " + i;
      products.push({ _id, sku, name, category: "Cotton saree", hsn: "5208", mrp: 250000, vendorId: vendor._id,
        color: "Copper", fabric: "Cotton", photoIds: [], createdAt: stamp, updatedAt: stamp });
      for (let j = 1; j <= 10; j++) {
        pieces.push({ code: pieceCode(sku, j), productId: _id, sku, vendorId: vendor._id,
          locationId: positions[(j - 1) % positions.length], status: j === 10 ? "sold" : "available", createdAt: stamp, updatedAt: stamp });
      }
      if (i === 1) refs.first = { id: _id, sku, code: pieceCode(sku, 3) };
    }
    await db.collection("products").insertMany(products);
    await db.collection("items").insertMany(pieces);
  }
}

async function addInvoices(db, refs, start, end) {
  const { locations } = refs;
  const shops = ["SH1", "SH2", "SH3", "SH4"].map((code) => locations[code]);
  const stamp = Date.now();
  for (let offset = start; offset < end; offset += 1000) {
    const records = Array.from({ length: Math.min(1000, end - offset) }, (_, n) => {
      const i = offset + n;
      const createdAt = new Date(stamp - (i % 500) * 86400000);
      return {
        number: "PERF-INV-" + (i + 1), locationId: shops[i % shops.length], channel: "store",
        status: i % 29 === 0 ? "cancelled" : "closed", supplyType: "intra", placeOfSupply: "33",
        customer: { name: "Performance sample" }, lines: [{ code: refs.first.code, sku: refs.first.sku, name: "Performance Cotton", total: 250000 }],
        totals: { grandTotal: 250000, taxable: 211864, cgst: 19068, sgst: 19068 },
        payments: [{ mode: "cash", status: "captured", amount: 250000 }], seller: { storeName: "Performance shop" }, createdAt, updatedAt: createdAt,
      };
    });
    await db.collection("invoices").insertMany(records);
  }
}

async function freshPiece(db, refs, location) {
  const code = "PERF-OPS-" + String(++refs.batch).padStart(5, "0");
  await db.collection("items").insertOne({
    code, sku: refs.first.sku, productId: refs.first.id, vendorId: refs.vendor._id, locationId: refs.locations[location],
    status: "available", createdAt: new Date(), updatedAt: new Date(),
  });
  return code;
}

async function explainPlans(db, refs) {
  const { first, locations } = refs;
  const explain = async (cursor) => {
    const result = await cursor.explain("executionStats");
    const indexes = new Set();
    function scan(node) {
      if (!node || typeof node !== "object") return;
      if (node.indexName) indexes.add(node.indexName);
      for (const value of Object.values(node)) scan(value);
    }
    scan(result.queryPlanner?.winningPlan);
    const { nReturned, totalDocsExamined, totalKeysExamined, executionTimeMillis } = result.executionStats;
    return { nReturned, totalDocsExamined, totalKeysExamined, executionTimeMillis, indexes: [...indexes] };
  };
  return {
    barcode: await explain(db.collection("items").find({ code: first.code }).limit(1)),
    sku: await explain(db.collection("products").find({ sku: first.sku }).limit(1)),
    partialName: await explain(db.collection("products").find({ name: /edle/i }).sort({ name: 1, sku: 1 }).limit(8)),
    webAvailability: await explain(db.collection("items").find(
      { productId: first.id, locationId: locations.WEB, status: "available" }, { projection: { _id: 0, productId: 1 } },
    )),
    invoiceHistory: await explain(db.collection("invoices").find({}).sort({ createdAt: -1, _id: -1 }).limit(25)),
  };
}

module.exports = { loadReferences, addScale, addInvoices, freshPiece, explainPlans };
