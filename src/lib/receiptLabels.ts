import { LABELS_PER_SHEET } from "./code39";

/**
 * Label print links for a receipt's existing piece codes: one link per sheet.
 * The labels page only reads existing pieces, so printing or reprinting never
 * creates codes or changes stock.
 */
export function labelBatches(codes: readonly string[]) {
  const labels = (n: number) => `${n} barcode ${n === 1 ? "label" : "labels"}`;
  return Array.from({ length: Math.ceil(codes.length / LABELS_PER_SHEET) }, (_, index) => {
    const start = index * LABELS_PER_SHEET;
    const batch = codes.slice(start, start + LABELS_PER_SHEET);
    return {
      codes: batch,
      href: `/admin/inventory/labels?codes=${encodeURIComponent(batch.join(","))}`,
      label: codes.length <= LABELS_PER_SHEET ? `Print ${labels(codes.length)}` : `Print labels ${start + 1}–${start + batch.length}`,
    };
  });
}
