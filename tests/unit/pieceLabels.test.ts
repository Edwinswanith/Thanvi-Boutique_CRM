import { describe, expect, it } from "vitest";
import { isReprintable, MAX_REPRINT_LABELS, reprintBlockReason, STATUS_LABEL } from "@/lib/pieceLabels";
import { LABELS_PER_SHEET } from "@/lib/code39";

describe("label reprint eligibility", () => {
  it("allows only pieces held at a location", () => {
    expect(["available", "reserved", "damaged", "returned"].every(isReprintable)).toBe(true);
    expect(["sold", "missing", "in_transit", "rented", "stitching"].some(isReprintable)).toBe(false);
    expect(reprintBlockReason("available")).toBe("");
    expect(reprintBlockReason("sold")).toContain("customer");
    expect(reprintBlockReason("rented")).toBe("Pieces that are rented are not at a location.");
    expect(STATUS_LABEL.reserved).toBe("On hold");
    expect(MAX_REPRINT_LABELS).toBe(LABELS_PER_SHEET);
  });
});
