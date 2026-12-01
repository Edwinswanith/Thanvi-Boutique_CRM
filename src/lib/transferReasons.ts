/**
 * Structured reasons for a direct stock transfer. Client-safe (no Mongoose): the
 * transfer form and the transfers service both use these rules.
 */
export type LocationKind = "godown" | "store" | "online";

export const TRANSFER_REASONS = [
  "replenishment",
  "new_collection",
  "redistribution",
  "seasonal_sale",
  "online_allocation",
  "return_to_godown",
  "other",
] as const;
export type TransferReason = (typeof TRANSFER_REASONS)[number];

export const TRANSFER_REASON_DETAIL_MAX = 120;

interface ReasonRule {
  label: string;
  /** Source and destination location types this reason applies to. */
  from: readonly LocationKind[];
  to: readonly LocationKind[];
}

const ALL: readonly LocationKind[] = ["godown", "store", "online"];

const RULES: Record<TransferReason, ReasonRule> = {
  replenishment: { label: "Stock replenishment", from: ["godown"], to: ALL },
  new_collection: { label: "New collection distribution", from: ["godown"], to: ALL },
  redistribution: { label: "Stock redistribution", from: ["godown", "store"], to: ["godown", "store"] },
  seasonal_sale: { label: "Seasonal / promotional sale", from: ALL, to: ["store", "online"] },
  online_allocation: { label: "Online stock allocation", from: ["godown", "store"], to: ["online"] },
  return_to_godown: { label: "Return to godown", from: ["store", "online"], to: ["godown"] },
  other: { label: "Other", from: ALL, to: ALL },
};

export function transferReasonLabel(reason: TransferReason): string {
  return RULES[reason].label;
}

/** "Other — Damaged border" or "Stock replenishment". */
export function describeTransferReason(reason: TransferReason, detail = ""): string {
  return reason === "other" && detail.trim() ? "Other — " + detail.trim() : RULES[reason].label;
}

/** Reasons that make sense for a move between these location types, in display order. */
export function reasonsFor(from: LocationKind | undefined, to: LocationKind | undefined): TransferReason[] {
  if (!from || !to) return [];
  return TRANSFER_REASONS.filter((reason) => RULES[reason].from.includes(from) && RULES[reason].to.includes(to));
}

export function isTransferReason(value: unknown): value is TransferReason {
  return typeof value === "string" && (TRANSFER_REASONS as readonly string[]).includes(value);
}
