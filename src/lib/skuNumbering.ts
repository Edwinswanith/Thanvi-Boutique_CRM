import { formatSeriesCode } from "./code39";

export const SKU_LENGTH_LIMIT = 30;
export const MAX_NUMBER_SEQUENCE = 999_999_999;
export const NUMBERING_METHODS = ["automatic", "custom-sku", "manual"] as const;
export const NUMBERING_SEPARATORS = ["-", ".", "+", "/"] as const;
export const PIECE_ORDERS = ["sku-first", "sequence-first"] as const;
export const CODE39_LABEL_REVIEW_LENGTH = 16;

export type NumberingMethod = (typeof NUMBERING_METHODS)[number];
export type NumberingSeparator = (typeof NUMBERING_SEPARATORS)[number];
export type PieceFormat = { order: (typeof PIECE_ORDERS)[number]; separator: NumberingSeparator; digits: number };
export type PieceSequence = PieceFormat & { next: number };
export type NumberingPolicy = {
  skuSeparator: "" | NumberingSeparator;
  piece: PieceFormat & { start: number };
  defaultMethod: NumberingMethod;
  allowCustomSku: boolean;
  allowManual: boolean;
};

export const LEGACY_PIECE_FORMAT: PieceFormat = { order: "sku-first", separator: "-", digits: 3 };
export const DEFAULT_NUMBERING: NumberingPolicy = {
  skuSeparator: "", piece: { ...LEGACY_PIECE_FORMAT, start: 1 },
  defaultMethod: "automatic", allowCustomSku: false, allowManual: false,
};

export function formatSku(prefix: string, next: number, digits: number, separator: NumberingPolicy["skuSeparator"]): string {
  return formatSeriesCode(prefix ? prefix + separator : "", next, digits);
}

export function formatPiece(sku: string, number: number, format: PieceFormat): string {
  const sequence = String(number).padStart(format.digits, "0");
  return format.order === "sku-first" ? `${sku}${format.separator}${sequence}` : `${sequence}${format.separator}${sku}`;
}

export function pieceSequenceNumber(code: string, sku: string, format: PieceFormat): number {
  const edge = format.order === "sku-first" ? sku + format.separator : format.separator + sku;
  const number = format.order === "sku-first"
    ? (code.startsWith(edge) ? code.slice(edge.length) : "")
    : (code.endsWith(edge) ? code.slice(0, -edge.length) : "");
  return /^\d+$/.test(number) && Number.isSafeInteger(Number(number)) ? Number(number) : 0;
}

export function needsLabelReview(code: string): boolean {
  return code.length > CODE39_LABEL_REVIEW_LENGTH;
}
