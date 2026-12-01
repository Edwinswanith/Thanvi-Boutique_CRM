import { describe, expect, it } from "vitest";
import { todayTotals } from "@/lib/salesHome";
import { Invoice } from "@/models/Invoice";
import { Location } from "@/models/Location";
import { createInvoice, previewInvoice } from "@/server/services/invoices";
import { receiveStock } from "@/server/services/receiving";
import { getSalesHome } from "@/server/services/salesHome";
import { createVendor } from "@/server/services/vendors";
import { actorWithRole, setupTestDb } from "../setup/db";

setupTestDb();

describe("Salesperson Home", () => {
  it("shows only the salesperson's own bills today and their bills waiting for payment", async () => {
    const sh1 = await Location.findOneAndUpdate({ code: "SH1" }, { $set: { gstin: "33ABCDE1234F1Z5" } }, { returnDocument: "after" }).lean();
    const sh1Id = String(sh1!._id);
    const [owner, asha, ravi] = await Promise.all([
      actorWithRole("owner"),
      actorWithRole("salesperson", { locationIds: [sh1Id], name: "Asha" }),
      actorWithRole("salesperson", { locationIds: [sh1Id], name: "Ravi" }),
    ]);
    const vendor = await createVendor(owner, { name: "Weaver" });
    const silk = await receiveStock(owner, { vendorId: vendor.id, locationId: sh1Id, name: "Silk saree", category: "Saree", hsn: "5007", mrp: 10_500, quantity: 3 });
    const bill = async (actor: typeof asha, code: string, name: string) => {
      const body = { locationId: sh1Id, lines: [{ code }], payment: { mode: "cash" }, customer: { name } };
      const preview = await previewInvoice(actor, body);
      return createInvoice(actor, { ...body, expectedGrandTotal: preview.totals.grandTotal });
    };
    const first = await bill(asha, silk.codes[0], "Priya");
    const waiting = await bill(asha, silk.codes[1], "");
    await bill(ravi, silk.codes[2], "Meena");
    await Invoice.updateOne({ _id: waiting.id }, { $set: { status: "open" } });

    const home = await getSalesHome(asha);
    expect(home.location).toMatchObject({ name: "Shop 1" });
    expect(home.today.map((row) => row.number).sort()).toEqual([first.number, waiting.number].sort());
    expect(home.today.find((row) => row.id === first.id)).toMatchObject({ customer: "Priya", pieces: 1, mode: "cash", status: "closed" });
    expect(home.waiting).toMatchObject([{ id: waiting.id, customer: "Walk-in", status: "open" }]);
    expect(todayTotals(home)).toMatchObject({ bills: 2, sold: 1, pieces: 1 });
    expect(todayTotals(home).amount).toBe(home.today.find((row) => row.id === first.id)!.amount);

    const other = await getSalesHome(ravi);
    expect(other.today).toHaveLength(1);
    expect(other.waiting).toEqual([]);
  });
});
