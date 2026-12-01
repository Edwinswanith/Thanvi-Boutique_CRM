import { describe, expect, it } from "vitest";
import { AuditLog } from "@/models/AuditLog";
import { Bin } from "@/models/Bin";
import { Item } from "@/models/Item";
import { Location } from "@/models/Location";
import { NumberSeries } from "@/models/NumberSeries";
import { Product } from "@/models/Product";
import { Role } from "@/models/Role";
import { StockMovement } from "@/models/StockMovement";
import { Transfer } from "@/models/Transfer";
import { User } from "@/models/User";
import { WebListing } from "@/models/WebListing";
import { getDashboardActivity } from "@/server/services/dashboardActivity";
import { receiveStock } from "@/server/services/receiving";
import { getPublishedBySlug } from "@/server/services/storefront";
import { listTransferQueue, listTransferTasks } from "@/server/services/transferQueues";
import { listDispatchPieces } from "@/server/services/transferPicking";
import { hasAvailableTransferPhoto, searchAvailableTransferProducts } from "@/server/services/transferProducts";
import { describeIncomingProducts } from "@/server/services/transferReceiving";
import {
  approveTransfer, cancelTransfer, createTransfer, describeTransferStock, dispatchTransfer, getTransfer, hasTransferPhoto, receiveTransfer,
  rejectTransfer, reviewTransferDifferences, searchTransferProducts, updateDirectPlan, validateDispatchScan, validateReceiptScan,
} from "@/server/services/transfers";
import { createVendor } from "@/server/services/vendors";
import { actorWithRole, setupTestDb } from "../setup/db";

setupTestDb();

async function fixture() {
  const locations = await Location.find({ code: { $in: ["GD1", "GD2", "SH1", "SH2", "WEB"] } }).lean();
  const id = (code: string) => String(locations.find((loc) => loc.code === code)!._id);
  const [owner, head, staff, manager, otherManager] = await Promise.all([
    actorWithRole("owner"), actorWithRole("manager-head"), actorWithRole("godown-staff", { locationIds: [id("GD2")] }),
    actorWithRole("manager", { locationIds: [id("SH1")] }), actorWithRole("manager", { locationIds: [id("SH2")] }),
  ]);
  const vendor = await createVendor(owner, { name: "Banarasi test weaver" });
  await NumberSeries.updateOne({ key: "sku" }, { $set: { next: 1003 } });
  const product = await receiveStock(owner, {
    name: "Banarasi Silk Saree", hsn: "5007", category: "Silk saree", quantity: 10, mrp: 3540,
    locationId: id("GD2"), vendorId: vendor.id,
  });
  const path = { fromLocationId: id("GD2"), toLocationId: id("SH1") };
  const request = () => createTransfer(manager, { ...path, lines: [{ productId: product.productId, sku: product.sku, qty: 3 }] });
  const direct = () => createTransfer(staff, { ...path, direct: true });
  const counts = () => Promise.all([
    Item.countDocuments({ sku: product.sku, locationId: id("GD2"), status: "available" }),
    Item.countDocuments({ sku: product.sku, status: "in_transit" }),
    Item.countDocuments({ sku: product.sku, locationId: id("SH1"), status: "available" }),
  ]);
  return { owner, head, staff, manager, otherManager, product, path, request, direct, counts, id, vendor };
}

describe("stock transfers with separate approval and dispatch", () => {
  it("searches live stock for direct planning by name, SKU, category and eligible barcode", async () => {
    const { owner, staff, manager, product, path, id, vendor } = await fixture();
    const photoId = product.productId;
    await Product.updateOne({ _id: product.productId }, { $set: { photoIds: [photoId] } });
    await Item.updateOne({ code: product.codes[9] }, { $set: { status: "reserved" } });
    const otherLocation = await receiveStock(owner, {
      name: "Elsewhere Cotton", hsn: "5208", category: "Cotton saree", quantity: 1, mrp: 1600,
      vendorId: vendor.id, locationId: id("GD1"),
    });
    const sold = await receiveStock(owner, {
      name: "Sold Cotton", hsn: "5208", category: "Cotton saree", quantity: 1, mrp: 1600,
      vendorId: vendor.id, locationId: path.fromLocationId,
    });
    await Item.updateOne({ code: sold.codes[0] }, { $set: { status: "sold" } });

    const search = (q: string) => searchAvailableTransferProducts(staff, { from: path.fromLocationId, q });
    const available = [{ id: product.productId, sku: product.sku, name: "Banarasi Silk Saree", category: "Silk saree", photoId, available: 9 }];
    for (const query of ["", "bAnArAsI", product.sku, "silk saree", product.codes[0].toLowerCase()]) {
      expect(await search(query)).toEqual(available);
    }
    for (const query of ["Cotton", otherLocation.codes[0], sold.sku, product.codes[9]]) {
      expect(await search(query)).toEqual([]);
    }
    await expect(searchAvailableTransferProducts(staff, { from: id("GD1") })).rejects.toMatchObject({ status: 403 });
    await expect(searchAvailableTransferProducts(manager, { from: path.fromLocationId })).rejects.toMatchObject({ status: 403 });
    expect(await hasAvailableTransferPhoto(staff, path.fromLocationId, product.productId, photoId)).toBe(true);
    expect(await hasAvailableTransferPhoto(staff, path.fromLocationId, sold.productId, photoId)).toBe(false);
  });

  it("plans, edits, verifies and receives exact quantities of two direct-transfer products", async () => {
    const { owner, staff, head, manager, product, path, direct, counts, id, vendor } = await fixture();
    const [second, unrelated] = await Promise.all(["Kanchi Cotton", "Unplanned Georgette"].map((name) => receiveStock(owner, {
      name, hsn: "5208", category: "Saree", quantity: 2, mrp: 1600, vendorId: vendor.id, locationId: path.fromLocationId,
    })));
    await Product.updateOne({ _id: second.productId }, { $set: { photoIds: [second.productId] } });
    const base = { ...path, direct: true, planned: true, reason: "replenishment", note: "Planned for Shop 1" };
    const line = { sku: product.sku, qty: 1 };
    const extra = { productId: second.productId, qty: 1 };
    const ledger = await StockMovement.countDocuments();

    await expect(createTransfer(staff, { ...base, lines: [] })).rejects.toThrow("Add at least one product");
    await expect(createTransfer(staff, { ...base, planned: false, lines: [line] })).rejects.toThrow("Continue to barcode verification");
    await expect(createTransfer(staff, { ...base, lines: [{ ...line, qty: 0 }] })).rejects.toThrow();
    await expect(createTransfer(staff, { ...base, lines: [{ ...line, qty: 11 }] })).rejects.toThrow("Only 10 available piece(s)");
    await expect(createTransfer(staff, { ...base, lines: [line, { productId: product.productId, qty: 1 }] })).rejects.toThrow("appears twice");
    expect(await Transfer.countDocuments()).toBe(0);

    const plan = await createTransfer(staff, { ...base, lines: [line, extra] });
    expect(plan).toMatchObject({ direct: true, planned: true, status: "approved", planVersion: 1, items: [] });
    expect(await describeTransferStock(plan)).toEqual([
      expect.objectContaining({ sku: product.sku, qty: 1, available: 10 }),
      expect.objectContaining({ sku: second.sku, qty: 1, available: 2, photoId: second.productId }),
    ]);
    expect(await hasTransferPhoto(plan, second.productId)).toBe(true);
    await expect(approveTransfer(head, plan.id)).rejects.toThrow("Only pending requests");
    expect((await listDispatchPieces(staff, plan.id, {})).total).toBe(12);
    expect((await listDispatchPieces(staff, plan.id, { q: unrelated.codes[0] })).rows).toEqual([]);
    expect((await listDispatchPieces(staff, plan.id, { productId: second.productId })).rows.map(({ code }) => code)).toEqual(second.codes);

    const [first, next, excess] = product.codes;
    await expect(validateDispatchScan(staff, plan.id, { code: "UNKNOWN-001" })).rejects.toThrow("No physical piece");
    await expect(validateDispatchScan(staff, plan.id, { code: unrelated.codes[0] })).rejects.toThrow("not on the transfer plan");
    await expect(validateDispatchScan(staff, plan.id, { code: next, codes: [first] })).rejects.toThrow("plan allows only 1");
    await expect(dispatchTransfer(staff, plan.id, { codes: [first] })).rejects.toThrow("Scan all 1 planned piece(s) of " + second.sku);

    const edit = { planVersion: 1, lines: [{ ...line, qty: 2 }, extra] };
    await expect(updateDirectPlan(manager, plan.id, edit)).rejects.toMatchObject({ status: 403 });
    await expect(updateDirectPlan({ ...staff, locationIds: [id("GD1")] }, plan.id, edit)).rejects.toMatchObject({ status: 403 });
    await expect(updateDirectPlan(staff, plan.id, { ...edit, lines: [{ ...extra, qty: 3 }] })).rejects.toThrow("Only 2 available piece(s)");
    expect(await updateDirectPlan(staff, plan.id, edit)).toMatchObject({ planVersion: 2, lines: [{ qty: 2 }, { qty: 1 }] });
    await expect(updateDirectPlan(staff, plan.id, edit)).rejects.toThrow("The transfer plan changed");
    expect(await AuditLog.findOne({ reference: plan.ref, action: "transfer.update_plan" }).lean()).toMatchObject({
      before: { planVersion: 1 }, after: { planVersion: 2, lines: [{ sku: product.sku, qty: 2 }, { sku: second.sku, qty: 1 }] },
    });

    expect(await validateDispatchScan(staff, plan.id, { code: next, codes: [first] })).toMatchObject({ code: next, sku: product.sku });
    await expect(validateDispatchScan(staff, plan.id, { code: first, codes: [first] })).rejects.toThrow("already on this transfer");
    await expect(dispatchTransfer(staff, plan.id, { codes: [first, next, excess] })).rejects.toThrow("plan allows only 2");
    expect(await counts()).toEqual([10, 0, 0]);
    expect(await Item.countDocuments({ sku: second.sku, locationId: path.fromLocationId, status: "available" })).toBe(2);
    expect(await StockMovement.countDocuments()).toBe(ledger);

    await validateDispatchScan(staff, plan.id, { code: second.codes[0], codes: [first, next] });
    const competing = await direct();
    await dispatchTransfer(staff, competing.id, { codes: [second.codes[0]] });
    await expect(dispatchTransfer(staff, plan.id, { codes: [first, next, second.codes[0]] })).rejects.toThrow("is in transit");
    expect(await counts()).toEqual([10, 0, 0]);
    expect(await getTransfer(staff, plan.id)).toMatchObject({ status: "approved", items: [] });

    const codes = [first, next, second.codes[1]];
    expect(await dispatchTransfer(staff, plan.id, { codes })).toMatchObject({ status: "in_transit", planVersion: 2 });
    expect(await counts()).toEqual([8, 2, 0]);
    expect(await Item.countDocuments({ code: { $in: codes }, status: "in_transit" })).toBe(3);
    await expect(updateDirectPlan(staff, plan.id, { ...edit, planVersion: 2 })).rejects.toThrow("awaiting dispatch");
    const received = await receiveTransfer(manager, plan.id, { codes });
    expect(received).toMatchObject({ status: "received", items: codes.map((code) => ({ code, received: true })) });
    expect(await counts()).toEqual([8, 0, 2]);
    expect(await Item.countDocuments({ code: { $in: codes }, locationId: path.toLocationId, status: "available" })).toBe(3);
    expect(await StockMovement.countDocuments({ reference: plan.ref, type: "dispatch" })).toBe(3);
    expect(await StockMovement.countDocuments({ reference: plan.ref, type: "transfer_receive" })).toBe(3);
  });

  it("recovers the direct method when the product lines and creation audit survived a missing marker", async () => {
    const { owner, staff, manager, product, path, vendor, counts } = await fixture();
    const unrelated = await receiveStock(owner, { name: "Other design", hsn: "5007", category: "Silk saree", quantity: 1,
      mrp: 1100, vendorId: vendor.id, locationId: path.fromLocationId });
    const created = await createTransfer(staff, { ...path, direct: true, planned: true, reason: "replenishment", lines: [{ sku: product.sku, qty: 2 }] });
    await Transfer.updateOne({ ref: created.ref }, { $unset: { planVersion: 1, planned: 1 } }, { strict: false });

    const recovered = await getTransfer(staff, created.id);
    expect(recovered).toMatchObject({ planned: true, planVersion: 1, planIssue: null, lines: [{ sku: product.sku, qty: 2 }] });
    expect(await describeTransferStock(recovered)).toEqual([expect.objectContaining({ sku: product.sku, qty: 2, available: 10 })]);
    expect((await listDispatchPieces(staff, created.id, {})).total).toBe(10);
    expect((await listDispatchPieces(staff, created.id, { q: unrelated.sku })).rows).toEqual([]);
    await expect(validateDispatchScan(staff, created.id, { code: unrelated.codes[0] })).rejects.toThrow("not on the transfer plan");
    await expect(dispatchTransfer(staff, created.id, { codes: product.codes.slice(0, 1) })).rejects.toThrow("Scan all 2 planned");
    expect(await counts()).toEqual([10, 0, 0]);
    expect(await Transfer.findOne({ ref: created.ref }).lean()).not.toHaveProperty("planVersion");
    const codes = product.codes.slice(0, 2);
    await dispatchTransfer(staff, created.id, { codes });
    await receiveTransfer(manager, created.id, { codes });
    expect(await counts()).toEqual([8, 0, 2]);
  });

  it("blocks picking, scanning and dispatch when a planned transfer loses its saved products", async () => {
    const { staff, product, path, counts, direct } = await fixture();
    const created = await createTransfer(staff, { ...path, direct: true, planned: true, reason: "replenishment", lines: [{ sku: product.sku, qty: 2 }] });
    await Transfer.updateOne({ ref: created.ref }, { $set: { lines: [] }, $unset: { planVersion: 1 } });

    expect(await getTransfer(staff, created.id)).toMatchObject({ planned: true, planVersion: 1, planIssue: expect.stringContaining("incomplete"), items: [] });
    await expect(listDispatchPieces(staff, created.id, {})).rejects.toThrow("incomplete");
    await expect(validateDispatchScan(staff, created.id, { code: product.codes[0] })).rejects.toThrow("incomplete");
    await expect(dispatchTransfer(staff, created.id, { codes: [product.codes[0]] })).rejects.toThrow("incomplete");
    expect(await counts()).toEqual([10, 0, 0]);
    expect(await updateDirectPlan(staff, created.id, { planVersion: 1, lines: [{ sku: product.sku, qty: 2 }] })).toMatchObject({
      planned: true, planVersion: 2, planIssue: null,
    });
    expect(await Transfer.findOne({ ref: created.ref }).lean()).toMatchObject({ planned: true, planVersion: 2 });

    const scanOnly = await direct();
    expect(scanOnly).toMatchObject({ planned: false, planVersion: null, planIssue: null });
    expect((await listDispatchPieces(staff, scanOnly.id, {})).total).toBe(10);
    expect(await counts()).toEqual([10, 0, 0]);
  });

  it("reserves stock at approval and dispatches the held pieces while direct transfers use available stock", async () => {
    const { head, staff, manager, product, path, request, direct, counts } = await fixture();
    const options = await searchTransferProducts(manager, { from: path.fromLocationId, to: path.toLocationId, q: "Banarasi" });
    expect(options).toEqual([expect.objectContaining({ id: product.productId, sku: "TB1003", available: 10 })]);
    expect(await searchTransferProducts(manager, { from: path.fromLocationId, to: path.toLocationId, q: "tb1003" })).toEqual(options);
    const transfer = await request();
    expect(transfer).toMatchObject({ status: "requested", direct: false, items: [] });
    expect(await counts()).toEqual([10, 0, 0]);
    expect(await describeTransferStock(transfer)).toEqual([expect.objectContaining({ name: "Banarasi Silk Saree", qty: 3, available: 10 })]);

    const approved = await approveTransfer(head, transfer.id);
    expect(approved).toMatchObject({ status: "approved", approvedBy: head.name, approvedAt: expect.any(String), reservedAt: expect.any(String), items: [] });
    expect(await counts()).toEqual([7, 0, 0]);
    const codes = product.codes.slice(0, 3);
    expect(await Item.countDocuments({ transferId: transfer.id, status: "reserved", locationId: path.fromLocationId })).toBe(3);
    expect(await StockMovement.countDocuments({ reference: transfer.ref, type: "reserve", toStatus: "reserved" })).toBe(3);
    for (const [i, code] of codes.entries()) {
      expect(await validateDispatchScan(staff, transfer.id, { code, codes: codes.slice(0, i) })).toEqual({
        code, productId: product.productId, sku: product.sku, name: "Banarasi Silk Saree",
      });
    }
    expect(await counts()).toEqual([7, 0, 0]);
    const sent = await dispatchTransfer(staff, transfer.id, { codes });
    expect(sent).toMatchObject({ status: "in_transit", dispatchedBy: staff.name, dispatchedAt: expect.any(String) });
    expect(await counts()).toEqual([7, 3, 0]);
    const received = await receiveTransfer(manager, transfer.id, { codes });
    expect(received).toMatchObject({ status: "received", receivedBy: manager.name, receivedAt: expect.any(String) });
    expect(received.items.map((piece) => piece.code)).toEqual(codes);
    expect(await counts()).toEqual([7, 0, 3]);

    const another = await direct();
    expect(another).toMatchObject({ status: "approved", direct: true, approvedBy: staff.name });
    const more = product.codes.slice(3, 6);
    await dispatchTransfer(staff, another.id, { codes: more });
    expect(await counts()).toEqual([4, 3, 3]);
    await receiveTransfer(manager, another.id, { codes: more });
    expect(await counts()).toEqual([4, 0, 6]);
  });

  it("checks requestable stock, whole quantities and combined duplicate rows at submission", async () => {
    const { manager, product, path, id } = await fixture();
    for (const [index, status] of ["sold", "reserved", "missing", "damaged", "in_transit"].entries()) {
      await Item.updateOne({ code: product.codes[5 + index] }, { $set: { status } });
    }
    const submit = (qty: number, fromLocationId = path.fromLocationId) =>
      createTransfer(manager, { ...path, fromLocationId, lines: [{ productId: product.productId, qty }] });
    await expect(submit(3)).resolves.toMatchObject({ status: "requested" });
    await expect(submit(5)).resolves.toMatchObject({ status: "requested" });
    await expect(submit(14)).rejects.toMatchObject({ status: 409, message: expect.stringContaining("14 requested, 9 short") });
    await expect(submit(1, id("GD1"))).rejects.toMatchObject({ status: 409, message: expect.stringContaining("0 pieces") });
    for (const qty of [0, -1, 1.5]) await expect(submit(qty)).rejects.toThrow();
    await expect(createTransfer(manager, { ...path, lines: [
      { productId: product.productId, qty: 3 }, { sku: product.sku, qty: 3 },
    ] })).rejects.toMatchObject({ status: 409, message: expect.stringContaining("6 requested, 1 short") });
    expect(await searchTransferProducts(manager, { from: id("GD1"), to: path.toLocationId, ids: product.productId })).toEqual([
      expect.objectContaining({ id: product.productId, available: 0 }),
    ]);
    expect(await Transfer.countDocuments()).toBe(2);
    expect(await StockMovement.countDocuments({ type: "reserve" })).toBe(0);
  });

  it("blocks approval after stock falls and keeps the requested quantities", async () => {
    const { head, staff, manager, product, path, direct } = await fixture();
    const requested = await createTransfer(manager, { ...path, lines: [{ sku: product.sku, qty: 8 }] });
    const outgoing = await direct();
    await dispatchTransfer(staff, outgoing.id, { codes: product.codes.slice(0, 3) });
    await expect(approveTransfer(head, requested.id)).rejects.toMatchObject({ status: 409, message: expect.stringContaining("8 requested, 1 short") });
    expect(await getTransfer(manager, requested.id)).toMatchObject({ status: "requested", reservedAt: null, lines: [{ qty: 8 }] });
    expect(await StockMovement.countDocuments({ reference: requested.ref, type: "reserve" })).toBe(0);
  });

  it("serializes competing approvals and dispatches, and releases the winning hold on cancellation", async () => {
    const { head, staff, manager, otherManager, product, path, direct, counts } = await fixture();
    const requesters = [manager, otherManager];
    const approvers = [head, await actorWithRole("manager-head", { name: "Second Manager Head" })];
    await Item.updateMany({ code: { $in: product.codes.slice(5) } }, { $set: { status: "damaged" } });
    const orders = await Promise.all(requesters.map((requester) => createTransfer(requester, {
      ...path, toLocationId: requester.locationIds[0], lines: [{ sku: product.sku, qty: 4 }],
    })));
    const approvals = await Promise.allSettled(orders.map(({ id }, index) => approveTransfer(approvers[index], id)));
    const winner = approvals.findIndex(({ status }) => status === "fulfilled");
    expect(winner).toBeGreaterThanOrEqual(0);
    expect(approvals[1 - winner]).toMatchObject({ status: "rejected", reason: { status: 409 } });
    const approved = orders[winner];
    const waiting = orders[1 - winner];
    expect(await Item.countDocuments({ transferId: approved.id, status: "reserved" })).toBe(4);
    expect(await Item.countDocuments({ transferId: waiting.id, status: "reserved" })).toBe(0);
    expect(await counts()).toEqual([1, 0, 0]);
    const outgoing = await direct();
    await expect(dispatchTransfer(staff, outgoing.id, { codes: [product.codes[0]] })).rejects.toThrow("is reserved");
    await expect(rejectTransfer(approvers[winner], approved.id)).rejects.toMatchObject({ status: 409 });
    expect(await cancelTransfer(requesters[winner], approved.id)).toMatchObject({
      status: "cancelled", approvedBy: approvers[winner].name, lines: [{ qty: 4 }],
    });
    expect(await counts()).toEqual([5, 0, 0]);
    expect(await StockMovement.countDocuments({ reference: approved.ref, type: "release", toStatus: "available" })).toBe(4);
    await approveTransfer(approvers[1 - winner], waiting.id);
    const codes = product.codes.slice(0, 4);
    const dispatches = await Promise.allSettled(Array.from({ length: 2 }, () => dispatchTransfer(staff, waiting.id, { codes })));
    expect(dispatches.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    expect(dispatches.find(({ status }) => status === "rejected")).toMatchObject({ reason: { status: 409 } });
    expect(await StockMovement.countDocuments({ reference: waiting.ref, type: "dispatch" })).toBe(4);
    expect(await Item.countDocuments({ transferId: waiting.id, status: "reserved" })).toBe(0);
    expect(await counts()).toEqual([1, 4, 0]);
  });

  it("keeps an excessive legacy approval intact until an authorized user cancels it", async () => {
    const { head, staff, manager, product, path, counts } = await fixture();
    await Item.updateMany({ code: { $in: product.codes.slice(5) } }, { $set: { status: "damaged" } });
    const legacy = await Transfer.create({
      ref: "LEGACY-OVER", ...path, direct: false, status: "approved", approvedBy: head.name, approvedAt: new Date(),
      lines: [{ productId: product.productId, sku: product.sku, qty: 14 }],
    });
    const viewed = await getTransfer(staff, legacy.id);
    expect(await describeTransferStock(viewed)).toEqual([expect.objectContaining({ qty: 14, available: 5 })]);
    await expect(dispatchTransfer(staff, legacy.id, { codes: product.codes.slice(0, 5) })).rejects.toThrow("Scan all 14");
    expect(await getTransfer(staff, legacy.id)).toMatchObject({ status: "approved", items: [], lines: [{ qty: 14 }] });
    expect(await cancelTransfer(staff, legacy.id)).toMatchObject({ status: "cancelled", approvedBy: head.name, lines: [{ qty: 14 }] });
    expect(await counts()).toEqual([5, 0, 0]);
    expect(await createTransfer(manager, { ...path, lines: [{ sku: product.sku, qty: 5 }] })).toMatchObject({ status: "requested" });
  });

  it("rejects invalid scans and dispatches without changing inventory", async () => {
    const { owner, head, staff, manager, product, request, id, vendor } = await fixture();
    const wrongProduct = await receiveStock(owner, { name: "Other silk", hsn: "5007", category: "Silk saree", quantity: 1, mrp: 1100, vendorId: vendor.id, locationId: id("GD2") });
    const wrongLocation = await receiveStock(owner, { existingSku: product.sku, quantity: 1, vendorId: vendor.id, locationId: id("GD1") });
    const sold = product.codes[9];
    const reserved = product.codes[8];
    const damaged = product.codes[7];
    await Item.bulkWrite([
      { updateOne: { filter: { code: sold }, update: { $set: { status: "sold" } } } },
      { updateOne: { filter: { code: reserved }, update: { $set: { status: "reserved" } } } },
      { updateOne: { filter: { code: damaged }, update: { $set: { status: "damaged" } } } },
    ]);
    const transfer = await request();
    await expect(approveTransfer(manager, transfer.id)).rejects.toMatchObject({ status: 403 });
    await expect(approveTransfer(staff, transfer.id)).rejects.toMatchObject({ status: 403 });
    await approveTransfer(head, transfer.id);

    const pick = await listDispatchPieces(staff, transfer.id, {});
    expect(pick.total).toBe(3);
    expect(pick.rows.map((item) => item.code)).toEqual(product.codes.slice(0, 3));
    expect((await listDispatchPieces(staff, transfer.id, { productId: wrongProduct.productId })).rows).toEqual([]);
    await expect(listDispatchPieces(head, transfer.id, {})).rejects.toMatchObject({ status: 403 });
    await expect(listDispatchPieces({ ...staff, locationIds: [id("GD1")] }, transfer.id, {})).rejects.toMatchObject({ status: 403 });

    const before = await Item.find().sort({ code: 1 }).lean();
    const ledger = await StockMovement.countDocuments();
    const [a, b, c, d] = product.codes;
    const failures = [
      { code: transfer.ref, codes: [], message: "No physical piece" },
      { code: product.sku, codes: [], message: "No physical piece" },
      { code: "MISSING-001", codes: [], message: "No physical piece" },
      { code: a, codes: [a], message: "already on this transfer" },
      { code: wrongProduct.codes[0], codes: [], message: "not requested" },
      { code: wrongLocation.codes[0], codes: [], message: "another location" },
      { code: sold, codes: [], message: "is sold" },
      { code: reserved, codes: [], message: "is reserved" },
      { code: damaged, codes: [], message: "is damaged" },
      { code: d, codes: [a, b, c], message: "allows only 3" },
    ];
    for (const { code, codes, message } of failures) {
      await expect(validateDispatchScan(staff, transfer.id, { code, codes })).rejects.toThrow(message);
      await expect(dispatchTransfer(staff, transfer.id, { codes: [...codes, code] })).rejects.toThrow(message);
    }
    await expect(dispatchTransfer(staff, transfer.id, { codes: [a, b] })).rejects.toThrow("Scan all 3");
    await expect(validateDispatchScan(head, transfer.id, { code: a })).rejects.toMatchObject({ status: 403 });
    await expect(dispatchTransfer(head, transfer.id, { codes: [a, b, c] })).rejects.toMatchObject({ status: 403 });
    await expect(dispatchTransfer(manager, transfer.id, { codes: [a, b, c] })).rejects.toMatchObject({ status: 403 });
    expect(await Item.find().sort({ code: 1 }).lean()).toEqual(before);
    expect(await StockMovement.countDocuments()).toBe(ledger);
    expect(await getTransfer(staff, transfer.id)).toMatchObject({ status: "approved", items: [] });
  });

  it("lists real pieces with storage, search, filters and pagination for approved dispatches", async () => {
    const { head, staff, product, manager, direct, path } = await fixture();
    const transfer = await createTransfer(manager, { ...path, lines: [{ sku: product.sku, qty: 9 }] });
    await expect(listDispatchPieces(staff, transfer.id, {})).rejects.toMatchObject({ status: 409 });
    await approveTransfer(head, transfer.id);
    const bin = await Bin.create({ locationId: path.fromLocationId, code: "R2-S3", zone: "Silk" });
    await Item.updateOne({ code: product.codes[0] }, { $set: { binId: bin.id } });
    const first = await listDispatchPieces(staff, transfer.id, { q: "Banarasi" });
    expect(first).toMatchObject({ total: 9, page: 1, limit: 8 });
    expect(first.rows[0]).toEqual({ code: product.codes[0], sku: product.sku, name: "Banarasi Silk Saree", status: "reserved", binCode: "R2-S3", zone: "Silk" });
    expect(first.rows[1].binCode).toBeNull();
    const second = await listDispatchPieces(staff, transfer.id, { page: "2" });
    expect(second.rows.map((item) => item.code)).toEqual(product.codes.slice(8, 9));
    expect((await listDispatchPieces(staff, transfer.id, { storage: "shelved", q: "r2-s3" })).rows).toEqual([first.rows[0]]);
    expect((await listDispatchPieces(staff, transfer.id, { storage: "unshelved", productId: product.productId })).total).toBe(8);

    const directTransfer = await direct();
    expect((await listDispatchPieces(staff, directTransfer.id, { q: product.codes[0] })).rows).toEqual([]);
    expect((await listDispatchPieces(staff, directTransfer.id, { q: product.codes[9] })).rows).toEqual([
      expect.objectContaining({ code: product.codes[9], status: "available" }),
    ]);
    await dispatchTransfer(staff, directTransfer.id, { codes: [product.codes[9]] });
    expect((await listDispatchPieces(staff, transfer.id, {})).total).toBe(9);
    await expect(listDispatchPieces(staff, directTransfer.id, {})).rejects.toMatchObject({ status: 409 });
  });

  it("combines repeated request lines and requires the full quantity of each approved SKU", async () => {
    const { owner, staff, head, manager, product, vendor, path } = await fixture();
    const second = await receiveStock(owner, {
      name: "Another saree", hsn: "5007", category: "Silk saree", quantity: 1, mrp: 1100,
      vendorId: vendor.id, locationId: path.fromLocationId,
    });
    const transfer = await createTransfer(manager, { ...path, lines: [
      { sku: product.sku, qty: 1 }, { productId: product.productId, qty: 1 }, { sku: second.sku, qty: 1 },
    ] });
    const approved = await approveTransfer(head, transfer.id);
    expect(await describeTransferStock(approved)).toEqual([
      expect.objectContaining({ sku: product.sku, qty: 2, available: 2 }),
      expect.objectContaining({ sku: second.sku, qty: 1, available: 1 }),
    ]);
    expect((await listDispatchPieces(staff, approved.id, { productId: second.productId })).rows.map(({ code }) => code)).toEqual(second.codes);
    await expect(dispatchTransfer(staff, approved.id, { codes: product.codes.slice(0, 2) })).rejects.toThrow("Scan all 1 approved piece(s) of " + second.sku);
    expect(await dispatchTransfer(staff, approved.id, { codes: [...product.codes.slice(0, 2), second.codes[0]] })).toMatchObject({ status: "in_transit" });
  });

  it("rejects or reviews with the right permission and preserves partial receipts and shortages", async () => {
    const { head, staff, manager, product, request, counts, id, otherManager } = await fixture();
    const rejected = await request();
    await expect(rejectTransfer(staff, rejected.id)).rejects.toMatchObject({ status: 403 });
    expect(await rejectTransfer(head, rejected.id)).toMatchObject({
      status: "cancelled", rejected: true, cancelledBy: head.name, cancelledAt: expect.any(String),
    });
    expect(await counts()).toEqual([10, 0, 0]);

    const transfer = await request();
    await approveTransfer(head, transfer.id);
    const codes = product.codes.slice(0, 3);
    await dispatchTransfer(staff, transfer.id, { codes });
    await expect(receiveTransfer(otherManager, transfer.id, { codes })).rejects.toMatchObject({ status: 403 });
    await expect(receiveTransfer(head, transfer.id, { codes })).rejects.toMatchObject({ status: 403 });
    await receiveTransfer(manager, transfer.id, { codes: codes.slice(0, 2) });
    expect(await counts()).toEqual([7, 1, 2]);
    expect((await getTransfer(manager, transfer.id)).status).toBe("in_transit");

    const ledger = await StockMovement.countDocuments();
    await receiveTransfer(manager, transfer.id, { codes: codes.slice(0, 2) });
    expect(await StockMovement.countDocuments()).toBe(ledger);
    await receiveTransfer(manager, transfer.id, { final: true, missingCodes: [codes[2]], reason: "fewer_arrived" });
    expect(await getTransfer(manager, transfer.id)).toMatchObject({ status: "received", shortCodes: [codes[2]] });
    expect(await counts()).toEqual([7, 1, 2]);
    await expect(receiveTransfer(manager, transfer.id, { codes })).rejects.toMatchObject({ status: 409 });

    expect((await listTransferTasks(head, id("SH1"))).rows[0].transfer.id).toBe(transfer.id);
    await expect(reviewTransferDifferences(manager, transfer.id, { note: "Investigated" })).rejects.toMatchObject({ status: 403 });
    const reviewed = await reviewTransferDifferences(head, transfer.id, { note: "Confirm shortage with Godown 2" });
    expect(reviewed.differenceReview).toMatchObject({ by: head.name, note: "Confirm shortage with Godown 2" });
    expect(await counts()).toEqual([7, 1, 2]);
    // Reviewing acknowledges the shortage; the missing piece still needs a stock resolution.
    expect((await listTransferTasks(head, id("SH1"))).rows).toEqual([expect.objectContaining({ label: "Resolve missing pieces" })]);
  });

  it("verifies only this shipment and rejects invalid receipt batches without writing inventory or audit rows", async () => {
    const { staff, manager, otherManager, head, product, request, direct, counts } = await fixture();
    const transfer = await request();
    const other = await direct();
    const [a, b, c, otherCode, unrelated] = product.codes;
    await approveTransfer(head, transfer.id);
    const sent = await dispatchTransfer(staff, transfer.id, { codes: [a, b, c] });
    await dispatchTransfer(staff, other.id, { codes: [otherCode] });
    expect(await describeIncomingProducts(sent)).toEqual([expect.objectContaining({ name: "Banarasi Silk Saree", sku: product.sku, codes: [a, b, c] })]);
    expect(await validateReceiptScan(manager, transfer.id, { code: a.toLowerCase() })).toEqual({ code: a });
    await expect(validateReceiptScan(manager, transfer.id, { code: a, codes: [a] })).rejects.toThrow("already verified");
    await expect(validateReceiptScan(staff, transfer.id, { code: a })).rejects.toMatchObject({ status: 403 });
    await expect(validateReceiptScan(otherManager, transfer.id, { code: a })).rejects.toMatchObject({ status: 403 });
    await expect(validateReceiptScan(head, transfer.id, { code: a })).rejects.toMatchObject({ status: 403 });

    const before = await counts();
    const audit = await AuditLog.countDocuments();
    for (const [code, message] of [
      [transfer.ref, "transfer reference"], [product.sku, "product SKU"], ["UNKNOWN-999", "No physical piece"],
      [otherCode, "another transfer"], [unrelated, "was not dispatched"],
    ]) {
      await expect(validateReceiptScan(manager, transfer.id, { code })).rejects.toThrow(message);
      await expect(receiveTransfer(manager, transfer.id, { codes: [a, code] })).rejects.toThrow(message);
    }
    await expect(receiveTransfer(manager, transfer.id, { codes: [a, a] })).rejects.toThrow("appears twice");
    expect(await counts()).toEqual(before);
    expect(await AuditLog.countDocuments()).toBe(audit);

    const partial = await receiveTransfer(manager, transfer.id, { codes: [a] });
    expect(partial).toMatchObject({ status: "in_transit", receivedBy: manager.name, receivedAt: expect.any(String) });
    await expect(validateReceiptScan(manager, transfer.id, { code: a })).rejects.toThrow("already been received");
    await expect(receiveTransfer(manager, transfer.id, { codes: [b], final: true, missingCodes: [a, c], reason: "fewer_arrived" })).rejects.toThrow("missing pieces changed");
    expect(await counts()).toEqual([6, 3, 1]);
    const closed = await receiveTransfer(manager, transfer.id, { codes: [b], final: true, missingCodes: [c], reason: "fewer_arrived" });
    expect(closed).toMatchObject({ status: "received", shortCodes: [c], excessCodes: [] });
    expect(await counts()).toEqual([6, 2, 2]);
    expect(await AuditLog.findOne({ reference: transfer.ref, action: "transfer.receive" }).lean()).toMatchObject({ after: { received: 2, missingCodes: [c] } });
  });

  it("receives a direct shipment into authorized WEB stock exactly once", async () => {
    const { staff, owner, manager, product, id } = await fixture();
    const webManager = { ...manager, locationIds: [id("WEB")] };
    const transfer = await createTransfer(staff, { fromLocationId: id("GD2"), toLocationId: id("WEB"), direct: true });
    await WebListing.create({ productId: product.productId, slug: "draft-receipt", title: "Silk saree", status: "draft" });
    const codes = product.codes.slice(0, 2);
    const shipment = await dispatchTransfer(staff, transfer.id, { codes });
    expect(await describeIncomingProducts(shipment)).toEqual([expect.objectContaining({ sku: product.sku, codes })]);
    await expect(receiveTransfer(manager, transfer.id, { codes })).rejects.toMatchObject({ status: 403 });
    const wrongBin = await Bin.create({ code: "SHOP-SHELF", locationId: id("SH1") });
    await expect(receiveTransfer(owner, transfer.id, { codes, binId: wrongBin.id })).rejects.toThrow("bin is not in this location");
    const completed = await receiveTransfer(webManager, transfer.id, { codes });
    expect(completed.status).toBe("received");
    expect(await Item.countDocuments({ locationId: id("WEB"), status: "available", code: { $in: codes } })).toBe(2);
    expect(await getPublishedBySlug("draft-receipt")).toBeNull();
    expect(await WebListing.findOne({ slug: "draft-receipt" }).lean()).toMatchObject({ status: "draft" });
    await expect(receiveTransfer(webManager, transfer.id, { codes })).rejects.toMatchObject({ status: 409 });
    expect(await StockMovement.countDocuments({ reference: transfer.ref, type: "transfer_receive" })).toBe(2);
    expect((await listTransferTasks(webManager, id("WEB"))).rows).toEqual([]);
  });

  it("shows WEB receiving work and commits each piece only for a receiver with destination access", async () => {
    const { staff, head, product, direct, id } = await fixture();
    const webId = id("WEB");
    const webHead = { ...head, role: { ...head.role, permissions: [...head.role.permissions, "transfers.receive_web"] } };
    const shopHead = { ...webHead, role: { ...webHead.role, allLocations: false }, locationIds: [id("SH1")] };
    const editor = await actorWithRole("content-editor");
    const [first, second, shopCode] = product.codes;
    const transfer = await createTransfer(staff, {
      fromLocationId: id("GD2"), toLocationId: webId, direct: true, planned: true, reason: "online_allocation",
      lines: [{ productId: product.productId, qty: 2 }],
    });
    await WebListing.create({ productId: product.productId, slug: "web-receipt", title: "Silk saree", status: "published" });
    expect(await getDashboardActivity(webHead, webId)).toMatchObject({
      stock: { available: 0, incoming: 0 }, tasks: { rows: [] },
    });
    await dispatchTransfer(staff, transfer.id, { codes: [first, second] });
    const shop = await direct();
    await dispatchTransfer(staff, shop.id, { codes: [shopCode] });

    const incoming = { transfer: { id: transfer.id, status: "in_transit" }, receipt: { productNames: ["Banarasi Silk Saree"], awaiting: 2 } };
    expect(await listTransferTasks(head, webId)).toMatchObject({
      total: 0, rows: [], monitoring: [{ ...incoming, label: "View incoming transfer" }], webReceivingUnassigned: false,
    });
    expect(await getDashboardActivity(webHead, webId)).toMatchObject({
      stock: { available: 0, incoming: 2 },
      tasks: { total: 1, rows: [{ ...incoming, label: "Receive transfer" }], monitoring: [] },
    });
    expect((await getDashboardActivity(webHead)).stock?.incoming).toBe(3);
    expect((await getDashboardActivity(webHead, id("GD2"))).stock).toEqual({ available: 7, incoming: 0 });
    const stockOnly = { ...shopHead, locationIds: [webId], role: { ...shopHead.role, permissions: ["inventory.view"] } };
    expect(await getDashboardActivity(stockOnly, webId)).toEqual({ tasks: null, stock: { available: 0, incoming: 2 } });
    await expect(getDashboardActivity(stockOnly, id("SH1"))).rejects.toMatchObject({ status: 403 });
    const transfersOnly = { ...head, role: { ...head.role, permissions: ["transfers.view"] } };
    expect(await getDashboardActivity(transfersOnly, webId)).toMatchObject({ stock: null, tasks: { monitoring: [incoming] } });
    expect((await listTransferTasks(webHead)).rows).toHaveLength(1);
    expect((await listTransferTasks(webHead, id("SH1"))).rows).toEqual([]);
    expect(await listTransferTasks(shopHead, webId)).toMatchObject({ rows: [], monitoring: [] });
    expect((await listTransferQueue(head, "incoming", webId, 0)).rows).toMatchObject([{ id: transfer.id }]);
    expect((await listTransferQueue(staff, "incoming", webId, 0)).rows).toEqual([]);

    for (const denied of [head, staff, shopHead, editor]) {
      await expect(validateReceiptScan(denied, transfer.id, { code: first })).rejects.toMatchObject({ status: 403 });
      await expect(receiveTransfer(denied, transfer.id, { codes: [first] })).rejects.toMatchObject({ status: 403 });
    }
    await expect(validateReceiptScan(webHead, shop.id, { code: shopCode })).rejects.toMatchObject({ status: 403 });
    await expect(receiveTransfer(webHead, shop.id, { codes: [shopCode] })).rejects.toMatchObject({ status: 403 });
    await expect(validateReceiptScan(webHead, transfer.id, { code: shopCode })).rejects.toThrow("another transfer");
    expect(await validateReceiptScan(webHead, transfer.id, { code: first })).toEqual({ code: first });
    expect(await getPublishedBySlug("web-receipt")).toMatchObject({ availableQuantity: 0 });

    const partial = await receiveTransfer(webHead, transfer.id, { codes: [first] });
    expect(partial).toMatchObject({ status: "in_transit", receivedBy: webHead.name });
    expect(await getDashboardActivity(webHead, webId)).toMatchObject({
      stock: { available: 1, incoming: 1 },
      tasks: { rows: [{ transfer: { id: transfer.id }, receipt: { awaiting: 1 } }] },
    });
    expect((await getDashboardActivity(webHead)).stock?.incoming).toBe(2);
    await expect(validateReceiptScan(webHead, transfer.id, { code: first })).rejects.toThrow("already been received");
    await receiveTransfer(webHead, transfer.id, { codes: [first] });
    expect(await StockMovement.countDocuments({ reference: transfer.ref, type: "transfer_receive" })).toBe(1);
    expect(await getPublishedBySlug("web-receipt")).toMatchObject({ availableQuantity: 1 });

    const completed = await receiveTransfer(webHead, transfer.id, { codes: [second] });
    expect(completed).toMatchObject({
      status: "received", receivedBy: webHead.name, receivedAt: expect.any(String),
      items: [{ code: first, received: true }, { code: second, received: true }],
    });
    await expect(receiveTransfer(webHead, transfer.id, { codes: [first, second] })).rejects.toMatchObject({ status: 409 });
    expect(await StockMovement.countDocuments({ reference: transfer.ref, type: "transfer_receive" })).toBe(2);
    expect(await Item.countDocuments({ locationId: webId, status: "in_transit" })).toBe(0);
    expect(await getPublishedBySlug("web-receipt")).toMatchObject({ availableQuantity: 2 });
    expect(await getDashboardActivity(webHead, webId)).toMatchObject({
      stock: { available: 2, incoming: 0 }, tasks: { rows: [], monitoring: [] },
    });
    expect((await getDashboardActivity(webHead)).stock?.incoming).toBe(1);
    expect((await listTransferQueue(head, "incoming", webId, 0)).total).toBe(0);
  });

  it("flags pending WEB stock to the administrator when no active employee can receive it", async () => {
    const { staff, head, owner, product, id } = await fixture();
    const webId = id("WEB");
    const transfer = await createTransfer(staff, { fromLocationId: id("GD2"), toLocationId: webId, direct: true });
    await dispatchTransfer(staff, transfer.id, { codes: [product.codes[0]] });
    await User.create({
      name: owner.name, email: owner.email, passwordHash: "test-only", roleId: owner.role.id,
    });
    const receiver = await Role.create({ name: "Test WEB receiver", slug: "test-web-receiver", permissions: ["transfers.view", "transfers.receive_web"] });
    const user = await User.create({
      name: "Test receiving employee", email: "receiver@test.local", passwordHash: "test-only",
      roleId: receiver.id, locationIds: [webId], active: false,
    });
    expect(await listTransferTasks(owner, webId)).toMatchObject({
      rows: [{ transfer: { id: transfer.id }, label: "Receive transfer" }], webReceivingUnassigned: true,
    });
    expect((await listTransferTasks(head, webId)).webReceivingUnassigned).toBe(false);
    await User.updateOne({ _id: user.id }, { active: true, locationIds: [id("SH1")] });
    expect((await listTransferTasks(owner, webId)).webReceivingUnassigned).toBe(true);
    await User.updateOne({ _id: user.id }, { locationIds: [webId] });
    expect((await listTransferTasks(owner, webId)).webReceivingUnassigned).toBe(false);
  });

  it("commits only one concurrent dispatch of a piece and rolls back the losing batch", async () => {
    const { staff, product, direct, counts, manager } = await fixture();
    const [a, b] = await Promise.all([direct(), direct()]);
    const [same, first, second] = product.codes;
    const race = await Promise.allSettled([
      dispatchTransfer(staff, a.id, { codes: [same, first] }),
      dispatchTransfer(staff, b.id, { codes: [same, second] }),
    ]);
    const winners = race.filter((result) => result.status === "fulfilled");
    expect(winners).toHaveLength(1);
    expect(await counts()).toEqual([8, 2, 0]);
    expect(await StockMovement.countDocuments({ code: same, type: "dispatch" })).toBe(1);
    const winner = winners[0].value;
    const loser = winner.id === a.id ? b : a;
    expect(await getTransfer(staff, loser.id)).toMatchObject({ status: "approved", items: [] });
    await expect(validateDispatchScan(staff, loser.id, { code: same })).rejects.toThrow("in transit");
    await expect(dispatchTransfer(staff, winner.id, { codes: [same] })).rejects.toMatchObject({ status: 409 });
    await receiveTransfer(manager, winner.id, { codes: winner.items.map((piece) => piece.code) });
    expect(await counts()).toEqual([8, 0, 2]);
    expect(await StockMovement.countDocuments({ code: same, type: "transfer_receive" })).toBe(1);
  });

  it("counts and pages the destination-filtered approval queue ahead of recent history", async () => {
    const { head, manager, staff, product, path, id, request } = await fixture();
    const first = await request();
    await Transfer.insertMany(Array.from({ length: 230 }, (_, i) => ({
      ...path, ref: "HIST-" + i, status: "received", createdAt: new Date(Date.now() + i + 100_000),
    })));
    await Transfer.insertMany(Array.from({ length: 26 }, (_, i) => ({
      ...path, ref: "PENDING-" + i, status: "requested",
      lines: [{ sku: product.sku, qty: 1 }], createdAt: new Date(Date.now() + i + 1000),
    })));
    const limitedHead = { ...head, role: { ...head.role, allLocations: false }, locationIds: [id("SH1")] };
    expect((await listTransferTasks(limitedHead, id("SH1"))).total).toBe(0);
    expect((await listTransferTasks(manager, id("SH1"))).total).toBe(0);
    expect((await listTransferTasks(staff, id("GD2"))).total).toBe(0);
    const tasks = await listTransferTasks(head, id("SH1"));
    expect(tasks).toMatchObject({ total: 27, approvals: 27 });
    expect(tasks.rows.map(({ transfer }) => transfer.ref)).toEqual(["PENDING-25", "PENDING-24", "PENDING-23", "PENDING-22", "PENDING-21"]);
    expect((await listTransferTasks(head, id("SH1"), 25, 25)).rows.some(({ transfer }) => transfer.id === first.id)).toBe(true);
    expect((await listTransferQueue(head, "open", id("SH1"), 25)).rows.some((transfer) => transfer.id === first.id)).toBe(true);
    await approveTransfer(head, first.id);
    expect((await listTransferTasks(head, id("SH1"))).approvals).toBe(26);
    expect((await listTransferTasks(staff, id("GD2"))).rows[0]).toMatchObject({ transfer: { id: first.id }, label: "Dispatch" });
  });

  it("stores a structured direct-transfer reason apart from notes, checked against the location types", async () => {
    const { staff, manager, path, id, product, request } = await fixture();
    const created = await createTransfer(staff, { ...path, direct: true, reason: "replenishment", note: "Weekend rush" });
    expect(created).toMatchObject({ direct: true, status: "approved", note: "Weekend rush", reason: { key: "replenishment", detail: "", label: "Stock replenishment" } });
    const raw = await Transfer.findById(created.id).lean();
    expect(raw).toMatchObject({ reason: "replenishment", note: "Weekend rush" });
    expect(raw?.reasonDetail).toBeUndefined();
    expect(await AuditLog.findOne({ action: "transfer.create_direct", reference: created.ref }).lean()).toMatchObject({ after: { reason: "replenishment" } });

    const other = await createTransfer(staff, { ...path, direct: true, reason: "other", reasonDetail: "Customer trial" });
    expect(other.reason).toEqual({ key: "other", detail: "Customer trial", label: "Other — Customer trial" });
    expect(other.note).toBe("");

    // Wrong reason for the location types, Other without detail, or a reason on a request: nothing is written.
    const before = await Transfer.countDocuments();
    await expect(createTransfer(staff, { ...path, direct: true, reason: "online_allocation" })).rejects.toMatchObject({ status: 422 });
    await expect(createTransfer(staff, { ...path, direct: true, reason: "return_to_godown" })).rejects.toMatchObject({ status: 422 });
    await expect(createTransfer(staff, { ...path, direct: true, reason: "other", reasonDetail: "  " })).rejects.toThrow(/Specify the reason/);
    await expect(createTransfer(staff, { ...path, direct: true, reason: "restock" })).rejects.toThrow();
    await expect(createTransfer(manager, { ...path, reason: "replenishment", lines: [{ productId: product.productId, sku: product.sku, qty: 1 }] })).rejects.toThrow(/direct transfers only/);
    expect(await Transfer.countDocuments()).toBe(before);

    const web = await createTransfer(await actorWithRole("owner"), { fromLocationId: id("GD2"), toLocationId: id("WEB"), direct: true, reason: "online_allocation" });
    expect(web.reason?.label).toBe("Online stock allocation");

    // Requests and transfers saved before reasons existed carry no reason, and keep their notes.
    const legacy = await createTransfer(staff, { ...path, direct: true, note: "Old free-text reason" });
    expect(legacy).toMatchObject({ reason: null, note: "Old free-text reason" });
    expect((await request()).reason).toBeNull();
  });
});
