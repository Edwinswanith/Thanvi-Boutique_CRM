import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { Bin } from "@/models/Bin";
import { Item } from "@/models/Item";
import { Location } from "@/models/Location";
import { Order } from "@/models/Order";
import { Product } from "@/models/Product";
import { ShopCart } from "@/models/ShopCart";
import { StockMovement } from "@/models/StockMovement";
import { Vendor } from "@/models/Vendor";
import { WebListing } from "@/models/WebListing";
import { changeShopCart } from "@/server/services/shopCart";
import { cancelTestOrder, placeTestOrder } from "@/server/services/shopCheckout";
import { salesOverview } from "@/server/services/analytics";
import { createInvoice } from "@/server/services/invoices";
import { getGodownHome } from "@/server/services/godownHome";
import { getOnlineFulfilmentOrder, getOnlineOrderQueue, updateOnlineFulfilment } from "@/server/services/orderFulfilment";
import { quoteShopOrder } from "@/server/services/shopPricing";
import { getPublishedBySlug } from "@/server/services/storefront";
import { approveTransfer, createTransfer } from "@/server/services/transfers";
import { actorWithRole, setupTestDb } from "../setup/db";

setupTestDb();

async function stock(extraOnlinePiece = false) {
  const web = await Location.findOne({ code: "WEB" }).orFail();
  const godown = await Location.findOne({ code: "GD2" }).orFail();
  const vendor = await Vendor.create({ code: "QA-VENDOR", name: "QA vendor" });
  const product = await Product.create({ sku: "QA", name: "QA Saree", category: "Saree", hsn: "5007", mrp: 105000, vendorId: vendor.id });
  await WebListing.create({ productId: product.id, slug: "qa-saree", title: "QA Saree", status: "published" });
  await Item.create([
    { code: "QA-001", productId: product.id, sku: "QA", vendorId: vendor.id, locationId: godown.id },
    { code: "QA-002", productId: product.id, sku: "QA", vendorId: vendor.id, locationId: web.id },
  ]);
  if (extraOnlinePiece) {
    await Item.create({ code: "QA-003", productId: product.id, sku: "QA", vendorId: vendor.id, locationId: godown.id });
  }
  return product;
}

function request(paymentMethod: "dummy" | "cod" = "dummy") {
  return {
    requestId: randomUUID(), paymentMethod,
    customer: { name: "QA customer", email: "qa@example.test", phone: "9000000000", address: "1 Test Street", city: "Chennai", state: "Tamil Nadu", postalCode: "600001" },
    lines: [{ slug: "qa-saree", quantity: 1, unitPrice: 105000 }],
  };
}

it("persists concurrent guest bag changes and checks current catalog data", async () => {
  const product = await stock(true);
  const cartId = randomUUID();
  const slug = "qa-saree";
  const add = { action: "add", slug } as const;
  await Promise.all([changeShopCart(cartId, add), changeShopCart(cartId, add)]);
  expect(await ShopCart.findById(cartId).lean()).toMatchObject({ lines: [{ slug, qty: 2 }] });
  expect((await changeShopCart(randomUUID(), { action: "refresh" })).lines).toEqual([]);
  expect((await changeShopCart(cartId, { action: "changeQuantity", slug, delta: 1 })).lines[0].qty).toBe(2);
  expect((await changeShopCart(cartId, { action: "changeQuantity", slug, delta: -1 })).lines[0].qty).toBe(1);
  await Product.updateOne({ _id: product.id }, { mrp: 115000 });
  expect((await changeShopCart(cartId, { action: "refresh" })).lines).toMatchObject([{ slug, qty: 1, price: 115000 }]);
  expect(await Item.countDocuments({ status: "available" })).toBe(3);
  await WebListing.updateOne({ slug }, { status: "draft" });
  expect(await changeShopCart(cartId, { action: "refresh" })).toEqual({ lines: [], removed: ["QA Saree"] });
  expect(await ShopCart.findById(cartId).lean()).toMatchObject({ lines: [] });
});

it("clears the purchased MongoDB bag lines when a test order commits", async () => {
  await stock(true);
  const cartId = randomUUID();
  const slug = "qa-saree";
  const add = { action: "add", slug } as const;
  await changeShopCart(cartId, add);
  const input = request();
  await expect(placeTestOrder({ ...input, expectedTotal: 1 }, cartId)).rejects.toMatchObject({ status: 409 });
  expect(await ShopCart.findById(cartId).lean()).toMatchObject({ lines: [{ slug, qty: 1 }] });

  const order = await placeTestOrder(input, cartId);
  expect(await ShopCart.findById(cartId).lean()).toMatchObject({ lines: [] });
  await changeShopCart(cartId, add);
  expect(await placeTestOrder(input, cartId)).toEqual(order);
  expect(await ShopCart.findById(cartId).lean()).toMatchObject({ lines: [{ slug, qty: 1 }] });
});

it("keeps additional units added to the bag after reviewing the order", async () => {
  await stock(true);
  const cartId = randomUUID();
  const slug = "qa-saree";
  const add = { action: "add", slug } as const;
  await changeShopCart(cartId, add);
  const input = request();
  const quote = await quoteShopOrder(input);
  await changeShopCart(cartId, add);

  const order = await placeTestOrder({ ...input, expectedTotal: quote.total }, cartId);
  expect(await ShopCart.findById(cartId).lean()).toMatchObject({ lines: [{ slug, qty: 1 }] });
  expect((await changeShopCart(cartId, { action: "refresh" })).lines).toMatchObject([{ slug, qty: 1, availableQuantity: 1 }]);
  expect(await placeTestOrder(input, cartId)).toEqual(order);
  expect(await ShopCart.findById(cartId).lean()).toMatchObject({ lines: [{ slug, qty: 1 }] });
  expect(await StockMovement.countDocuments({ reference: order.orderNumber, type: "reserve" })).toBe(1);
});

it("stops advertising buyable stock while the web channel is disabled", async () => {
  await stock();
  const input = request();
  expect(await getPublishedBySlug("qa-saree")).toMatchObject({ availableQuantity: 1 });
  await Location.updateOne({ code: "WEB" }, { $set: { active: false } });

  expect(await getPublishedBySlug("qa-saree")).toMatchObject({ availableQuantity: 0 });
  await expect(changeShopCart(randomUUID(), { action: "add", slug: "qa-saree" })).rejects.toMatchObject({ status: 409 });
  await expect(quoteShopOrder(input)).rejects.toMatchObject({ status: 409 });
  await expect(placeTestOrder(input)).rejects.toMatchObject({ status: 409 });
  expect(await Item.countDocuments({ status: "available" })).toBe(2);
});

it.each([["dummy", "test_paid"], ["cod", "pending"]] as const)("saves a %s order and reserves one Godown 2 piece", async (method, status) => {
  await stock();
  const input = request(method);
  const placed = await placeTestOrder(input);
  expect(placed).toMatchObject({ total: 105000, paymentStatus: status });
  expect(await placeTestOrder(input)).toEqual(placed);
  expect(await Order.countDocuments()).toBe(1);
  expect(await Order.findById(input.requestId).lean()).toMatchObject({ test: true, customer: input.customer, paymentMethod: method });
  expect(await Item.findOne({ code: "QA-001" }).lean()).toMatchObject({ status: "reserved", orderId: input.requestId });
  expect(await Item.findOne({ code: "QA-002" }).lean()).toMatchObject({ status: "available" });
  expect(await StockMovement.countDocuments({ reference: placed.orderNumber, type: "reserve" })).toBe(1);
  expect(await getPublishedBySlug("qa-saree")).toMatchObject({ availableQuantity: 0 });
  await expect(placeTestOrder({ ...input, customer: { ...input.customer, name: "Another name" } })).rejects.toMatchObject({ status: 409 });
});

it("rejects stale prices, unavailable quantities and partial orders", async () => {
  await stock();
  const input = request();
  await expect(placeTestOrder({ ...input, lines: [{ ...input.lines[0], unitPrice: 1 }] })).rejects.toMatchObject({ status: 409 });
  await expect(placeTestOrder({ ...input, lines: [{ ...input.lines[0], quantity: 2 }] })).rejects.toMatchObject({ status: 409 });
  await expect(placeTestOrder({ ...input, lines: [...input.lines, { slug: "missing", quantity: 1, unitPrice: 1 }] })).rejects.toMatchObject({ status: 409 });
  expect(await Order.countDocuments()).toBe(0);
  expect(await StockMovement.countDocuments()).toBe(0);
  expect(await Item.countDocuments({ status: "available" })).toBe(2);
});

it("checks received Godown 2 quantities before returning a shipping quote", async () => {
  await stock();
  const input = request();
  await expect(quoteShopOrder(input)).resolves.toMatchObject({ total: 105000 });
  await expect(quoteShopOrder({ ...input, lines: [{ ...input.lines[0], quantity: 2 }] }))
    .rejects.toMatchObject({ status: 409, message: expect.stringContaining("Only 1 piece(s)") });
  await Item.updateOne({ code: "QA-001" }, { $set: { status: "in_transit" } });
  await expect(quoteShopOrder(input))
    .rejects.toMatchObject({ status: 409, message: expect.stringContaining("Only 0 piece(s)") });
  expect(await Item.findOne({ code: "QA-002" }).lean()).toMatchObject({ status: "available" });
  expect(await Order.countDocuments()).toBe(0);
  expect(await StockMovement.countDocuments()).toBe(0);
});

it("allows only one of two shoppers to reserve the final Godown 2 piece", async () => {
  await stock();
  const results = await Promise.allSettled([placeTestOrder(request()), placeTestOrder(request("cod"))]);
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  expect(results.find((result) => result.status === "rejected")).toMatchObject({ reason: { status: 409 } });
  expect(await Order.countDocuments()).toBe(1);
  expect(await StockMovement.countDocuments({ type: "reserve" })).toBe(1);
});

it.each(["cod", "dummy"] as const)("cancels a %s test order and returns the exact pieces once", async (method) => {
  await stock();
  const input = request(method);
  const placed = await placeTestOrder(input);
  const owner = await actorWithRole("owner");
  const shopManager = await actorWithRole("manager");
  await expect(cancelTestOrder(shopManager, input.requestId)).rejects.toMatchObject({ status: 404 });
  await Promise.all([cancelTestOrder(owner, input.requestId), cancelTestOrder(owner, input.requestId)]);
  expect(await Order.findById(input.requestId).lean()).toMatchObject({ status: "cancelled", cancelledAt: expect.any(Date) });
  expect(await Item.findOne({ code: "QA-001" }).lean()).toMatchObject({ status: "available", orderId: null });
  expect(await StockMovement.countDocuments({ reference: placed.orderNumber, type: "release" })).toBe(1);
  expect(await getPublishedBySlug("qa-saree")).toMatchObject({ availableQuantity: 1 });
  await expect(placeTestOrder(input)).rejects.toMatchObject({ status: 409 });
  await expect(placeTestOrder(request(method))).resolves.toMatchObject({ total: 105000 });
});

it("shows an order to Godown 2, verifies every piece, and records shipment and delivery once", async () => {
  await stock(true);
  const [gd1, gd2, owner, head] = await Promise.all([
    Location.findOne({ code: "GD1" }).orFail(), Location.findOne({ code: "GD2" }).orFail(),
    actorWithRole("owner"), actorWithRole("manager-head"),
  ]);
  const worker = await actorWithRole("godown-staff", { locationIds: [gd2.id] });
  const receiving = await actorWithRole("godown-staff", { locationIds: [gd1.id] });
  const bin = await Bin.create({ locationId: gd2.id, code: "R1-S1" });
  await Item.updateOne({ code: "QA-001" }, { $set: { binId: bin.id } });
  const input = { ...request("cod"), lines: [{ slug: "qa-saree", quantity: 2, unitPrice: 105000 }] };
  const { requestId } = input;
  const placed = await placeTestOrder(input);

  expect((await getGodownHome(worker)).onlineOrders).toMatchObject({
    total: 1, rows: [{ number: placed.orderNumber, stage: "ready_to_pick", pieces: 2 }],
  });
  await expect(getOnlineOrderQueue(receiving)).rejects.toMatchObject({ status: 403 });
  await expect(getOnlineFulfilmentOrder(receiving, requestId)).rejects.toMatchObject({ status: 403 });
  await expect(updateOnlineFulfilment(receiving, requestId, { action: "scan", code: "QA-001" })).rejects.toMatchObject({ status: 403 });
  await expect(updateOnlineFulfilment(head, requestId, { action: "pack" })).rejects.toMatchObject({ status: 403 });
  const view = await getOnlineFulfilmentOrder(worker, requestId);
  expect(view).toMatchObject({
    location: gd2.name, customer: { name: input.customer.name, phone: input.customer.phone, address: input.customer.address },
    lines: [{ title: "QA Saree", sku: "QA", quantity: 2, pieces: [{ code: "QA-001", bin: "R1-S1", availableForPacking: true }, { code: "QA-003" }] }],
  });
  expect(view.customer).not.toHaveProperty("email");

  const dispatch = { action: "dispatch", courier: "Test courier", tracking: "TEST-123" };
  await expect(updateOnlineFulfilment(worker, requestId, dispatch)).rejects.toMatchObject({ status: 409 });
  await expect(updateOnlineFulfilment(worker, requestId, { action: "scan", code: "QA-002" })).rejects.toMatchObject({ status: 422 });
  const first = { action: "scan", code: "*qa-001*" };
  await Promise.all([updateOnlineFulfilment(worker, requestId, first), updateOnlineFulfilment(worker, requestId, first)]);
  expect((await getOnlineFulfilmentOrder(worker, requestId)).progress.scannedCodes).toEqual(["QA-001"]);
  await expect(updateOnlineFulfilment(worker, requestId, { action: "pack" })).rejects.toMatchObject({ status: 409 });
  await updateOnlineFulfilment(worker, requestId, { action: "scan", code: "QA-003" });
  expect(await updateOnlineFulfilment(worker, requestId, { action: "pack" })).toMatchObject({ stage: "packed", packedBy: worker.name });
  expect(await StockMovement.countDocuments({ type: "sale" })).toBe(0);
  const [sent, retry] = await Promise.all([
    updateOnlineFulfilment(worker, requestId, dispatch), updateOnlineFulfilment(worker, requestId, dispatch),
  ]);
  expect(sent).toMatchObject({ stage: "dispatched", shipment: { courier: "Test courier", tracking: "TEST-123", dispatchedBy: worker.name } });
  expect(retry).toEqual(sent);
  expect(await Item.countDocuments({ locationId: gd2.id, status: "sold", orderId: requestId, binId: null })).toBe(2);
  expect(await StockMovement.countDocuments({ reference: placed.orderNumber, type: "sale" })).toBe(2);
  await expect(cancelTestOrder(owner, requestId)).rejects.toMatchObject({ status: 409 });
  expect((await getGodownHome(worker)).onlineOrders).toMatchObject({ total: 0 });
  await updateOnlineFulfilment(worker, requestId, { action: "deliver" });
  expect(await getOnlineOrderQueue(worker, { history: true })).toMatchObject({
    total: 1, rows: [{ number: placed.orderNumber, stage: "delivered" }],
  });
  expect(await Order.findById(requestId).lean()).toMatchObject({ status: "confirmed", paymentStatus: "pending" });
});

it("does not let an online purchase and a shop request reserve the same piece", async () => {
  const product = await stock();
  const [godown, shop, head] = await Promise.all([
    Location.findOne({ code: "GD2" }).orFail(), Location.findOne({ code: "SH1" }).orFail(), actorWithRole("manager-head"),
  ]);
  const manager = await actorWithRole("manager", { locationIds: [shop.id] });
  const transfer = await createTransfer(manager, {
    fromLocationId: godown.id, toLocationId: shop.id, lines: [{ productId: product.id, qty: 1 }],
  });
  const results = await Promise.allSettled([placeTestOrder(request()), approveTransfer(head, transfer.id)]);
  expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
  expect(results.find(({ status }) => status === "rejected")).toMatchObject({ reason: { status: 409 } });
  expect(await Item.findOne({ code: "QA-001" }).lean()).toMatchObject({ status: "reserved" });
  expect(await StockMovement.countDocuments({ code: "QA-001", type: "reserve" })).toBe(1);
  expect(await Item.findOne({ code: "QA-002" }).lean()).toMatchObject({ status: "available" });
});

it("retains the Owner's cancellation path for earlier WEB orders", async () => {
  await stock();
  const input = request();
  const piece = await Item.findOneAndUpdate({ code: "QA-002" }, { $set: { status: "sold", orderId: input.requestId } }).orFail();
  await Order.create({
    _id: input.requestId, requestHash: "earlier-order", number: `WEB-${input.requestId.toUpperCase()}`, locationId: piece.locationId,
    total: 105000, customer: input.customer, paymentMethod: "dummy", paymentStatus: "test_paid",
    lines: [{ ...input.lines[0], title: "QA Saree", productId: piece.productId, itemIds: [piece.id] }],
  });
  const gd2 = await Location.findOne({ code: "GD2" }).orFail();
  const worker = await actorWithRole("godown-staff", { locationIds: [gd2.id] });
  await expect(getOnlineFulfilmentOrder(worker, input.requestId)).rejects.toMatchObject({ status: 404 });
  await cancelTestOrder(await actorWithRole("owner"), input.requestId);
  expect(await Item.findById(piece.id).lean()).toMatchObject({ locationId: piece.locationId, status: "available", orderId: null });
});

it("quotes shipping and GST, freezes the invoice and keeps test amounts out of revenue", async () => {
  await stock();
  const owner = await actorWithRole("owner");
  vi.stubEnv("SHOP_TEST_SHIPPING_PAISE", "10000");
  vi.stubEnv("SHOP_TEST_SHIPPING_GST_RATE", "10");
  try {
    const input = request("cod");
    const local = await quoteShopOrder(input);
    expect(local).toMatchObject({ shipping: 10000, igst: 0, total: 116000 });
    expect(local.cgst + local.sgst).toBe(6000);
    const interstate = await quoteShopOrder({ ...input, customer: { ...input.customer, state: "Karnataka" } });
    expect(interstate).toMatchObject({ shipping: 10000, cgst: 0, sgst: 0, igst: 6000, total: 116000 });
    await expect(placeTestOrder({ ...input, expectedTotal: 105000 })).rejects.toMatchObject({ status: 409 });
    expect(await Item.countDocuments({ status: "sold" })).toBe(0);
    const placed = await placeTestOrder({ ...input, expectedTotal: local.total });
    expect(placed).toMatchObject({ breakdown: local, invoiceUrl: expect.stringContaining("?token=") });
    vi.stubEnv("SHOP_TEST_SHIPPING_PAISE", "20000");
    expect(await placeTestOrder({ ...input, expectedTotal: local.total })).toEqual(placed);
    expect(await Order.findById(input.requestId).lean()).toMatchObject({ breakdown: local, lines: [{ hsn: "5007", gstRate: 5, taxable: 100000 }] });
    const dashboard = await salesOverview(owner, { range: "7d" });
    expect(dashboard.kpis.revenue.value).toBe(0);
    expect(dashboard.websiteOrders).toMatchObject({ cod: { count: 1, amount: 116000 }, invoiced: { count: 0, amount: 0 } });
    const shop = await Location.findOne({ code: "SH1" }).orFail();
    expect((await salesOverview(owner, { range: "7d", locationId: shop.id })).websiteOrders?.cod.count).toBe(0);
    await cancelTestOrder(owner, input.requestId);
    expect((await salesOverview(owner, { range: "7d" })).websiteOrders).toMatchObject({ cancelled: 1, cod: { count: 0, amount: 0 } });
    const web = await Location.findOne({ code: "WEB" }).orFail();
    await createInvoice(owner, { locationId: web.id, channel: "online", lines: [{ code: "QA-002" }], payment: { mode: "cash" } });
    expect((await salesOverview(owner, { range: "7d", locationId: web.id })).websiteOrders?.invoiced).toEqual({ count: 1, amount: 105000 });
  } finally {
    vi.unstubAllEnvs();
  }
});
