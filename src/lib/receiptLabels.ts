import { LABELS_PER_SHEET } from "./code39";

const MAX_PRINT_QUERY_LENGTH = 7_500;

/**
 * Label print links for a receipt's existing piece codes: one link per sheet.
 * The labels page only reads existing pieces, so printing or reprinting never
 * creates codes or changes stock.
 */
export function labelBatches(codes: readonly string[]) {
  const labels = (n: number) => `${n} barcode ${n === 1 ? "label" : "labels"}`;
  const batches: string[][] = [];
  let batch: string[] = [];
  let length = 0;
  for (const code of codes) {
    const encodedLength = encodeURIComponent(code).length;
    if (batch.length >= LABELS_PER_SHEET || length + encodedLength + 3 > MAX_PRINT_QUERY_LENGTH) {
      batches.push(batch);
      batch = [];
      length = 0;
    }
    length += encodedLength + (batch.length ? 3 : 0); // %2C separator
    batch.push(code);
  }
  if (batch.length) batches.push(batch);
  let start = 0;
  return batches.map(batch => {
    const first = start + 1;
    start += batch.length;
    return {
      codes: batch,
      href: `/admin/inventory/labels?codes=${encodeURIComponent(batch.join(","))}`,
      label: batches.length === 1 ? `Print ${labels(codes.length)}` : `Print labels ${first}–${start}`,
    };
  });
}
