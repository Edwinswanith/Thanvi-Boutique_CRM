import { describe, expect, it } from "vitest";
import { discrepancyProgress } from "@/lib/transferDiscrepancy";
import { buildTimeline } from "@/lib/transferTimeline";
import { AuditLog } from "@/models/AuditLog";
import { Item } from "@/models/Item";
import { Location } from "@/models/Location";
import { StockCount } from "@/models/StockCount";
import { StockMovement } from "@/models/StockMovement";
import type { Actor } from "@/server/actor";
import { receiveStock } from "@/server/services/receiving";
import { startStockCount, validateStockCountScan } from "@/server/services/stockCounts";
import { resolveMissingPiece, saveInvestigation } from "@/server/services/transferDiscrepancies";
import { describeDiscrepancy } from "@/server/services/transferDiscrepancyView";
import { listTransferTasks } from "@/server/services/transferQueues";
import { createTransfer, dispatchTransfer, getTransfer, receiveTransfer, reviewTransferDifferences } from "@/server/services/transfers";
import { createVendor } from "@/server/services/vendors";
import { actorWithRole, setupTestDb } from "../setup/db";

setupTestDb();

const NOTE = "Checked the delivery van and both stockrooms";

/** Godown 2 → Shop 2 direct transfer of two pieces: one received, one reported missing (like TR-00007). */
async function shortage(pieces = 2) {
  const locations = await Location.find({ code: { $in: ["GD1", "GD2", "SH2"] } }).lean();
  const id = (code: string) => String(locations.find((loc) => loc.code === code)!._id);
  const [owner, head, staff, manager] = await Promise.all([
    actorWithRole("owner"), actorWithRole("manager-head"),
    actorWithRole("godown-staff", { locationIds: [id("GD2")] }), actorWithRole("manager", { locationIds: [id("SH2")] }),
  ]);
  const vendor = await createVendor(owner, { name: "Discrepancy weaver" });
  const stock = await receiveStock(owner, {
    name: "Kanjivaram Silk", hsn: "5007", category: "Silk saree", quantity: pieces, mrp: 4200, locationId: id("GD2"), vendorId: vendor.id,
  });
  const transfer = await createTransfer(staff, { fromLocationId: id("GD2"), toLocationId: id("SH2"), direct: true });
  await dispatchTransfer(staff, transfer.id, { codes: stock.codes });
  await receiveTransfer(manager, transfer.id, { codes: [stock.codes[0]] });
  const missing = stock.codes.slice(1);
  await receiveTransfer(manager, transfer.id, { final: true, missingCodes: missing, reason: "fewer_arrived" });
  const item = (code: string) => Item.findOne({ code }).lean();
  return { owner, head, staff, manager, id, transfer, received: stock.codes[0], missing, code: missing[0], item };
}

const resolve = (actor: Actor, transferId: string, input: object) => resolveMissingPiece(actor, transferId, { note: NOTE, ...input });

describe("transfer discrepancy investigation and resolution", () => {
  it("shows a reported shortage as received with shortages, pending review, with the piece held in transit", async () => {
    const { head, transfer, code, received, id, item } = await shortage();
    const view = await getTransfer(head, transfer.id);
    expect(view).toMatchObject({ status: "received", shortCodes: [code], differenceReview: null, resolutions: [] });
    expect(discrepancyProgress(view)).toMatchObject({ stage: "review_pending", reported: 1, unresolved: [code], resolved: false });
    expect(await item(code)).toMatchObject({ status: "in_transit", locationId: expect.anything(), transferId: expect.anything() });

    const timeline = buildTimeline(view);
    expect(timeline.steps.map((step) => [step.title, step.state])).toEqual([
      ["Created", "complete"], ["Dispatched", "complete"], ["Received with shortages", "complete"],
      ["Discrepancy review", "current"], ["Resolved", "pending"],
    ]);
    expect(timeline).toMatchObject({ completed: 3, total: 5 });

    const details = await describeDiscrepancy(head, view);
    expect(details.pieces).toEqual([
      expect.objectContaining({ code: received, receipt: "received", status: "available", locationName: "Shop 2" }),
      expect.objectContaining({ code, receipt: "missing", status: "in_transit", locationName: "Shop 2", heldByTransfer: true,
        productName: "Kanjivaram Silk", lastMovement: expect.objectContaining({ type: "dispatch", from: "Godown 2", to: "Shop 2" }) }),
    ]);
    const tasks = await listTransferTasks(head, id("SH2"));
    expect(tasks.rows).toEqual([expect.objectContaining({ label: "Review discrepancy", transfer: expect.objectContaining({ id: transfer.id }) })]);
  });

  it("saves investigation notes and reviews without changing stock", async () => {
    const { head, manager, transfer, code, item, id } = await shortage();
    const before = await item(code);
    const ledger = await StockMovement.countDocuments();
    await expect(saveInvestigation(manager, transfer.id, { outcome: "investigating", note: NOTE })).rejects.toMatchObject({ status: 403 });
    await expect(saveInvestigation(head, transfer.id, { outcome: "investigating", note: "short" })).rejects.toThrow("at least 10");
    await expect(saveInvestigation(head, transfer.id, { outcome: "investigating", note: NOTE, code: "NOPE-1" })).rejects.toMatchObject({ status: 422 });

    const saved = await saveInvestigation(head, transfer.id, { outcome: "investigating", note: NOTE, code });
    expect(saved.investigation).toMatchObject({ outcome: "investigating", note: NOTE, code, by: head.name });
    const reviewed = await reviewTransferDifferences(head, transfer.id, { note: NOTE, outcome: "investigating" });
    expect(reviewed.differenceReview).toMatchObject({ by: head.name });
    expect(discrepancyProgress(reviewed).stage).toBe("resolution_pending");
    expect(buildTimeline(reviewed).steps.slice(-2).map((step) => step.state)).toEqual(["complete", "current"]);

    expect(await item(code)).toEqual(before);
    expect(await StockMovement.countDocuments()).toBe(ledger);
    expect(await AuditLog.countDocuments({ action: "transfer.investigation_note", reference: transfer.ref })).toBe(1);
    // The follow-up stays on the dashboard until the stock is resolved.
    expect((await listTransferTasks(head, id("SH2"))).rows).toEqual([expect.objectContaining({ label: "Resolve missing pieces" })]);
  });

  it("receives a late delivery at the destination after a partial receipt", async () => {
    const { head, transfer, code, item, id } = await shortage();
    await expect(resolve(head, transfer.id, { code, outcome: "arrived_late" })).rejects.toThrow("Scan or type the barcode");
    await expect(resolve(head, transfer.id, { code, outcome: "arrived_late", verifiedCode: "WRONG-1" })).rejects.toMatchObject({ status: 422 });

    const view = await resolve(head, transfer.id, { code, outcome: "arrived_late", verifiedCode: `*${code.toLowerCase()}*` });
    expect(await item(code)).toMatchObject({ status: "available", locationId: (await Location.findOne({ code: "SH2" }).lean())!._id, transferId: null });
    expect(view.items.every((piece) => piece.received)).toBe(true);
    expect(view.resolutions).toEqual([expect.objectContaining({ code, outcome: "arrived_late", toStatus: "available", locationName: "Shop 2", by: head.name })]);
    expect(view.differenceReview).toMatchObject({ by: head.name });
    expect(discrepancyProgress(view)).toMatchObject({ stage: "resolved", resolvedBy: head.name });
    expect(buildTimeline(view)).toMatchObject({ completed: 5, total: 5 });
    expect(await StockMovement.findOne({ code, type: "transfer_receive", reference: transfer.ref }).lean()).toMatchObject({ fromStatus: "in_transit", toStatus: "available" });
    expect(await AuditLog.findOne({ action: "transfer.resolve_discrepancy", reference: transfer.ref }).lean()).toMatchObject({
      actorName: head.name, after: expect.objectContaining({ code, outcome: "arrived_late", status: "available", locationName: "Shop 2" }),
    });
    expect((await listTransferTasks(head, id("SH2"))).total).toBe(0);
  });

  it("returns a piece found at the source and never double counts it", async () => {
    const { head, transfer, code, item, id } = await shortage();
    await resolve(head, transfer.id, { code, outcome: "found_at_source", verifiedCode: code });
    expect(await item(code)).toMatchObject({ status: "available", locationId: (await Location.findOne({ code: "GD2" }).lean())!._id, transferId: null });
    expect(await Item.countDocuments({ code })).toBe(1);
    expect(await Item.countDocuments({ status: "in_transit" })).toBe(0);
    expect(await Item.countDocuments({ status: "available", locationId: id("SH2") })).toBe(1);
  });

  it("adds a piece found at another location to that location only", async () => {
    const { head, transfer, code, item, id } = await shortage();
    await expect(resolve(head, transfer.id, { code, outcome: "found_elsewhere", verifiedCode: code })).rejects.toThrow("Choose where");
    await expect(resolve(head, transfer.id, { code, outcome: "found_elsewhere", verifiedCode: code, locationId: id("GD2") })).rejects.toThrow("Found at source");
    await resolve(head, transfer.id, { code, outcome: "found_elsewhere", verifiedCode: code, locationId: id("GD1") });
    expect(await item(code)).toMatchObject({ status: "available", locationId: expect.anything() });
    expect(String((await item(code))!.locationId)).toBe(id("GD1"));
  });

  it("records confirmed damage as non-sellable stock where the piece is", async () => {
    const { head, transfer, code, item, id } = await shortage();
    const view = await resolve(head, transfer.id, { code, outcome: "damaged", verifiedCode: code, locationId: id("SH2") });
    expect(await item(code)).toMatchObject({ status: "damaged", transferId: null });
    expect(await Item.countDocuments({ status: "available", locationId: id("SH2") })).toBe(1);
    expect(view.resolutions[0]).toMatchObject({ outcome: "damaged", toStatus: "damaged", locationName: "Shop 2" });
  });

  it("writes off a confirmed loss through an authorised adjustment that a later count can restore", async () => {
    const { head, transfer, code, item, id } = await shortage();
    await expect(resolve(head, transfer.id, { code, outcome: "lost" })).rejects.toThrow("searched");
    await resolve(head, transfer.id, { code, outcome: "lost", confirmSearch: true });
    expect(await item(code)).toMatchObject({ status: "missing", missingFrom: "available", transferId: null });
    expect(await StockMovement.findOne({ code, type: "adjustment", reference: transfer.ref }).lean()).toMatchObject({ toStatus: "missing", actorName: head.name });
    const count = await startStockCount(head, { locationId: id("SH2") });
    const live = await StockCount.findById(count.id).lean();
    expect(await validateStockCountScan(head, count.id, { code, version: live!.updatedAt.toISOString() })).toMatchObject({ kind: "found" });
  });

  it("refuses unauthorised corrections and keeps stock unchanged", async () => {
    const { head, manager, staff, transfer, code, item } = await shortage();
    const noAdjust = { ...head, role: { ...head.role, permissions: head.role.permissions.filter((p) => p !== "counts.approve") } };
    for (const actor of [manager, staff]) {
      await expect(resolve(actor, transfer.id, { code, outcome: "found_at_source", verifiedCode: code })).rejects.toMatchObject({ status: 403 });
    }
    await expect(resolve(noAdjust, transfer.id, { code, outcome: "found_at_source", verifiedCode: code })).rejects.toThrow("approve stock adjustments");
    // Notes are still allowed for a reviewer without adjustment authority.
    await expect(saveInvestigation(noAdjust, transfer.id, { outcome: "found_at_source", note: NOTE })).resolves.toBeTruthy();
    expect(await item(code)).toMatchObject({ status: "in_transit" });
  });

  it("accepts a resolution once, even when submitted twice at the same time", async () => {
    const { head, transfer, code, received } = await shortage();
    const ledger = await StockMovement.countDocuments();
    const attempts = await Promise.allSettled([
      resolve(head, transfer.id, { code, outcome: "found_at_source", verifiedCode: code }),
      resolve(head, transfer.id, { code, outcome: "arrived_late", verifiedCode: code }),
    ]);
    expect(attempts.filter((attempt) => attempt.status === "fulfilled")).toHaveLength(1);
    expect(await StockMovement.countDocuments()).toBe(ledger + 1);
    await expect(resolve(head, transfer.id, { code, outcome: "found_at_source", verifiedCode: code })).rejects.toMatchObject({ status: 409 });
    await expect(resolve(head, transfer.id, { code: received, outcome: "found_at_source", verifiedCode: received })).rejects.toMatchObject({ status: 409 });
    expect((await getTransfer(head, transfer.id)).resolutions).toHaveLength(1);
    await expect(saveInvestigation(head, transfer.id, { outcome: "other", note: NOTE })).rejects.toThrow("already resolved");
  });

  it("keeps the discrepancy open until every missing piece is resolved", async () => {
    const { head, transfer, missing, id } = await shortage(3);
    await resolve(head, transfer.id, { code: missing[0], outcome: "found_at_source", verifiedCode: missing[0] });
    const partial = await getTransfer(head, transfer.id);
    expect(discrepancyProgress(partial)).toMatchObject({ stage: "review_pending", unresolved: [missing[1]] });
    expect(buildTimeline(partial).steps.at(-1)).toMatchObject({ state: "pending", detail: "1 of 2 pieces resolved · stock correction pending" });
    expect((await listTransferTasks(head, id("SH2"))).total).toBe(1);
    const done = await resolve(head, transfer.id, { code: missing[1], outcome: "lost", confirmSearch: true });
    expect(discrepancyProgress(done).stage).toBe("resolved");
    expect((await listTransferTasks(head, id("SH2"))).total).toBe(0);
  });
});
