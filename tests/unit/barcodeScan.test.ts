import { describe, expect, it } from "vitest";
import { isBarcodeText, isScanTerminator, normalizeBarcode } from "@/lib/barcodeScan";

describe("barcode scanner text", () => {
  it("preserves Code 39 data and normalizes keyboard scanner text", () => {
    expect(normalizeBarcode("  demo-15-006\r\n")).toBe("DEMO-15-006");
    expect(normalizeBarcode("*tb-15-006*")).toBe("TB-15-006");
    expect(isBarcodeText("SILK .$/+% 1-001")).toBe(true);
  });

  it("rejects invalid or overlong labels without truncating them", () => {
    for (const code of ["", "*", "* *", "*TB-001", "TB?001", "TB\n001", "A".repeat(41)]) {
      expect(isBarcodeText(normalizeBarcode(code))).toBe(false);
    }
  });

  it("submits on Enter or carriage return and leaves normal typing alone", () => {
    expect(isScanTerminator("Enter")).toBe(true);
    expect(isScanTerminator("\r")).toBe(true);
    expect(isScanTerminator("Tab")).toBe(false);
    expect(isScanTerminator("A")).toBe(false);
  });
});
