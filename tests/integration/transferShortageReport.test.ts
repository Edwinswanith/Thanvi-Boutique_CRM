import { describe, expect, it } from "vitest";
import { discrepancyProgress } from "@/lib/transferDiscrepancy";
import { AuditLog } from "@/models/AuditLog";
import { Item } from "@/models/Item";
import { Location } from "@/models/Location";
import { StockMovement } from "@/models/StockMovement";
import { Transfer } from "@/models/Transfer";
import { receiveStock } from "@/server/services/receiving";
import { resolveMissingPiece } from "@/server/services/transferDiscrepancies";
import { listTransferTasks } from "@/server/services/transferQueues";
import { createTransfer, dispatchTransfer, getTransfer, receiveTransfer } from "@/server/services/transfers";
import { createVendor } from "@/server/services/vendors";
import { actorWithRole, setupTestDb } from "../setup/db";

setupTestDb();

/** Godown 2 → Shop 1: two designs (3 + 2 pieces), like TR-00018 but with a second product. */
async function scenario() {
  const locations = await Location.find({ code: { $in: ["GD2", "SH1", "SH2"] } }).lean();
  const id = (code: string) => String(locations.find((loc) => loc.code === code)!._id);
  const [owner, head, staff, manager, otherManager] = await Promise.all([
    actorWithRole("owner"), actorWithRole("manager-head"),
    actorWithRole("godown-staff", { locationIds: [id("GD2")] }),
    actorWithRole("manager", { locationIds: [id("SH1")], name: "Shop 1 Manager" }),
    actorWithRole("manager", { locationIds: [id("SH2")] }),
  ]);
  const vendor = await createVendor(owner, { name: "Shortage weaver" });
  const silk = await receiveStock(owner, { name: "Premium Mulberry Silk Saree", hsn: "5007", category: "Silk saree", quantity: 3, mrp: 5200, locationId: id("GD2"), vendorId: vendor.id });
  const cotton = await receiveStock(owner, { name: "Heritage Tissue Cotton Saree", hsn: "5208", category: "Cotton saree", quantity: 2, mrp: 1800, locationId: id("GD2"), vendorId: vendor.id });
  const transfer = await createTransfer(staff, { fromLocationId: id("GD2"), toLocationId: id("SH1"), direct: true, note: "Festival display stock" });
  await dispatchTransfer(staff, transfer.id, { codes: [...silk.codes, ...cotton.codes] });
  return { owner, head, staff, manager, otherManager, id, transfer, silk: silk.codes, cotton: cotton.codes };
}

const shelfCount = (locationId: string) => Item.countDocuments({ locationId, status: "available" });

describe("missing piece report on receipt", () => {
  it("receives everything without a shortage report", async () => {
    const { manager, transfer, silk, cotton } = await scenario();
    const view = await receiveTransfer(manager, transfer.id, { codes: [...silk, ...cotton] });
    expect(view).toMatchObject({ status: "received", shortCodes: [], shortageReport: null });
  });

  it("keeps a partial receipt open, then records the employee's report with server-side codes and counts", async () => {
    const { manager, head, owner, transfer, silk, cotton, id } = await scenario();
    // First batch: two silk pieces. The transfer stays in transit with three pending.
    const partial = await receiveTransfer(manager, transfer.id, { codes: [silk[0], silk[1]] });
    expect(partial).toMatchObject({ status: "in_transit", shortCodes: [], shortageReport: null });
    expect(partial.items.filter((piece) => piece.received)).toHaveLength(2);

    // Second batch verifies one cotton piece; silk[2] and cotton[1] did not arrive (two designs).
    const missing = [silk[2], cotton[1]];
    await expect(receiveTransfer(manager, transfer.id, { codes: [cotton[0]], final: true, missingCodes: missing }))
      .rejects.toThrow("Choose a reason");
    await expect(receiveTransfer(manager, transfer.id, { codes: [cotton[0]], final: true, missingCodes: missing, reason: "other", note: "  " }))
      .rejects.toThrow("Explain what you observed");
    await expect(receiveTransfer(manager, transfer.id, { codes: [cotton[0]], final: true, missingCodes: missing, reason: "lost" }))
      .rejects.toThrow();
    // The client cannot pick which barcodes are missing.
    await expect(receiveTransfer(manager, transfer.id, { codes: [cotton[0]], final: true, missingCodes: [silk[2]], reason: "fewer_arrived" }))
      .rejects.toMatchObject({ status: 409 });
    expect(await Transfer.countDocuments({ _id: transfer.id, shortageReport: { $ne: null } })).toBe(0);

    const movements = await StockMovement.countDocuments();
    const items = await Item.countDocuments();
    const before = Date.now();
    const view = await receiveTransfer(manager, transfer.id, {
      codes: [cotton[0]], final: true, missingCodes: missing, reason: "package_damaged",
      note: "Outer bag was torn when it arrived", missing: 99, dispatched: 1, received: 99,
    });
    expect(view.status).toBe("received");
    expect(view.shortCodes.sort()).toEqual([...missing].sort());
    expect(view.note).toBe("Festival display stock");
    expect(view.shortageReport).toMatchObject({
      reason: "package_damaged", note: "Outer bag was torn when it arrived", by: "Shop 1 Manager", locationName: "Shop 1",
      dispatched: 5, received: 3, missing: 2,
    });
    expect(view.shortageReport!.codes.sort()).toEqual([...missing].sort());
    expect(Date.parse(view.shortageReport!.at)).toBeGreaterThanOrEqual(before - 1000);
    const stored = await Transfer.findById(transfer.id).lean();
    expect(String(stored!.shortageReport!.byId)).toBe(manager.id);

    // Inventory: only the verified piece is received; missing pieces stay held in transit, nothing new is created.
    expect(await StockMovement.countDocuments()).toBe(movements + 1);
    expect(await Item.countDocuments()).toBe(items);
    expect(await shelfCount(id("SH1"))).toBe(3);
    for (const code of missing) expect(await Item.findOne({ code }).lean()).toMatchObject({ status: "in_transit" });
    expect(discrepancyProgress(view)).toMatchObject({ stage: "review_pending", resolved: false, reported: 2 });

    const audit = await AuditLog.findOne({ action: "transfer.receive", entityId: transfer.id }).lean();
    expect(audit?.after).toMatchObject({ shortageReason: "package_damaged", shortageNote: "Outer bag was torn when it arrived", short: 2 });
    expect(await AuditLog.countDocuments({ action: "transfer.receive_partial", entityId: transfer.id })).toBe(1);

    // Manager Head and Owner both get the review task with the report attached.
    for (const actor of [head, owner]) {
      const tasks = await listTransferTasks(actor, id("SH1"));
      const row = tasks.rows.find((task) => task.transfer.id === transfer.id);
      expect(row).toMatchObject({ label: "Review discrepancy", transfer: { shortageReport: { reason: "package_damaged", missing: 2 } } });
    }
  });

  it("treats a repeated submission as the same report and rejects other locations", async () => {
    const { manager, otherManager, staff, transfer, silk, cotton } = await scenario();
    const missing = [silk[2], ...cotton];
    await expect(receiveTransfer(otherManager, transfer.id, { codes: [silk[0]], final: true, missingCodes: [silk[1], ...missing], reason: "not_found" }))
      .rejects.toMatchObject({ status: 403 });
    await expect(receiveTransfer(staff, transfer.id, { codes: [silk[0]], final: true, missingCodes: [silk[1], ...missing], reason: "not_found" }))
      .rejects.toMatchObject({ status: 403 });

    const body = { codes: [silk[0], silk[1]], final: true, missingCodes: missing, reason: "not_found" };
    const first = await receiveTransfer(manager, transfer.id, body);
    const audits = await AuditLog.countDocuments({ entityId: transfer.id });
    const movements = await StockMovement.countDocuments();
    const again = await receiveTransfer(manager, transfer.id, body);
    expect(again.shortageReport).toEqual(first.shortageReport);
    expect(await AuditLog.countDocuments({ entityId: transfer.id })).toBe(audits);
    expect(await StockMovement.countDocuments()).toBe(movements);
    // A different set of codes after closing is not a replay.
    await expect(receiveTransfer(manager, transfer.id, { final: true, missingCodes: [silk[2]], reason: "not_found" })).rejects.toMatchObject({ status: 409 });
    await expect(receiveTransfer(otherManager, transfer.id, body)).rejects.toMatchObject({ status: 403 });
  });

  it("recovers a reported piece through the manager's resolution and keeps the original report", async () => {
    const { manager, head, transfer, silk, cotton, id } = await scenario();
    await receiveTransfer(manager, transfer.id, { codes: [...silk.slice(0, 2), ...cotton], final: true, missingCodes: [silk[2]], reason: "wrong_product", note: "A different blue saree came in the bag" });
    expect(await shelfCount(id("SH1"))).toBe(4);
    const view = await resolveMissingPiece(head, transfer.id, {
      code: silk[2], outcome: "arrived_late", verifiedCode: silk[2], note: "Found in the second delivery bag",
    });
    expect(await Item.findOne({ code: silk[2] }).lean()).toMatchObject({ status: "available" });
    expect(await shelfCount(id("SH1"))).toBe(5);
    expect(view.shortageReport).toMatchObject({ reason: "wrong_product", note: "A different blue saree came in the bag", missing: 1 });
    expect(discrepancyProgress(view).unresolved).toEqual([]);
    expect((await getTransfer(head, transfer.id)).excessCodes).toEqual([]);
  });
});
