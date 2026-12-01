import { isCode39Safe, toCode39 } from "./code39";

export const BARCODE_LENGTH_LIMIT = 40;

/** Some Code 39 scanners transmit the start and stop characters with the data. */
export function normalizeBarcode(value: string): string {
  const code = toCode39(value);
  return code.startsWith("*") && code.endsWith("*") ? code.slice(1, -1).trim() : code;
}

export function isBarcodeText(code: string): boolean {
  return code.length > 0 && code.length <= BARCODE_LENGTH_LIMIT && isCode39Safe(code);
}

export function isScanTerminator(key: string): boolean {
  return key === "Enter" || key === "\r";
}
