/**
 * User-facing transfer type, derived from the stored record:
 * a shop request (approved by Manager Head), a direct transfer with a saved
 * product plan, or a direct transfer whose pieces are chosen by scanning.
 */
export type TransferKind = "request" | "planned" | "scan";

export const MAX_TRANSFER_PIECES = 500;

export function transferKind(transfer: { direct: boolean; planned: boolean }): TransferKind {
  if (!transfer.direct) return "request";
  return transfer.planned ? "planned" : "scan";
}

export const TRANSFER_KIND_LABEL: Record<TransferKind, string> = {
  request: "Request-based transfer",
  planned: "Planned direct transfer",
  scan: "Direct transfer · Scan to select",
};

export const PICK_INSTRUCTION: Record<TransferKind, string> = {
  request: "Pick and verify the products approved by Manager Head.",
  planned: "Pick and verify the products selected in your transfer plan.",
  scan: "These products are already available at your godown. Choose only the pieces you want to send to the destination. You do not need to scan every available piece.",
};
