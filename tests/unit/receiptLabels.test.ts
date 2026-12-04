import { describe, expect, it } from "vitest";
import { LABELS_PER_SHEET } from "@/lib/code39";
import { labelBatches } from "@/lib/receiptLabels";

const codes = (n: number) => Array.from({ length: n }, (_, i) => `TB1000-${String(i + 1).padStart(3, "0")}`);

describe("receipt label printing", () => {
  it("prints exactly the receipt's codes, with the quantity in the button", () => {
    expect(labelBatches(codes(10))).toEqual([expect.objectContaining({ label: "Print 10 barcode labels", codes: codes(10) })]);
    expect(labelBatches(codes(1))[0].label).toBe("Print 1 barcode label");
    expect(decodeURIComponent(labelBatches(codes(3))[0].href)).toBe("/admin/inventory/labels?codes=TB1000-001,TB1000-002,TB1000-003");
  });

  it("splits large receipts into sheets covering every code once", () => {
    const all = codes(500);
    const batches = labelBatches(all);
    expect(batches.map((batch) => batch.label)).toEqual([`Print labels 1–${LABELS_PER_SHEET}`, `Print labels ${LABELS_PER_SHEET + 1}–500`]);
    expect(batches.flatMap((batch) => batch.codes)).toEqual(all);
  });

  it("batches longer URL-encoded supplier codes without skipping any labels", () => {
    const all = Array.from({ length: 300 }, (_, index) => `SUP${"/%".repeat(17)}${String(index).padStart(3, "0")}`);
    const batches = labelBatches(all);
    expect(batches.length).toBeGreaterThan(1);
    expect(batches.flatMap(batch => batch.codes)).toEqual(all);
    for (const batch of batches) {
      expect(batch.href.length).toBeLessThan(7600);
      expect(new URL(batch.href, "https://example.test").searchParams.get("codes")?.split(",")).toEqual(batch.codes);
    }
  });
});
