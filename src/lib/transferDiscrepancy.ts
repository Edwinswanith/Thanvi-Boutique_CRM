/**
 * Transfer discrepancy investigation and resolution rules. Client-safe (no
 * Mongoose): the discrepancy workspace, the timeline, the dashboard tasks and the
 * resolution service all read these.
 *
 * Reviewing a discrepancy only records that a manager investigated it. Resolving
 * a missing piece is a separate, authorised inventory correction per barcode.
 */
export const DISCREPANCY_OUTCOMES = [
  "found_at_source",
  "arrived_late",
  "found_elsewhere",
  "damaged",
  "lost",
  "investigating",
  "other",
] as const;
export type DiscrepancyOutcome = (typeof DISCREPANCY_OUTCOMES)[number];

/** Outcomes that change a piece's stock record. */
export const RESOLVING_OUTCOMES = ["found_at_source", "arrived_late", "found_elsewhere", "damaged", "lost"] as const;
export type ResolvingOutcome = (typeof RESOLVING_OUTCOMES)[number];

/**
 * What the receiving employee observed when reporting missing pieces. These are
 * observations, not investigation outcomes: a report never writes stock off.
 */
export const SHORTAGE_REASONS = ["fewer_arrived", "package_damaged", "not_found", "wrong_product", "other"] as const;
export type ShortageReason = (typeof SHORTAGE_REASONS)[number];

export const SHORTAGE_REASON_LABEL: Record<ShortageReason, string> = {
  fewer_arrived: "Fewer pieces arrived than expected",
  package_damaged: "Package damaged or opened",
  not_found: "Product not found after checking delivery",
  wrong_product: "Incorrect product delivered",
  other: "Other",
};

export const SHORTAGE_NOTE_MAX = 500;
/** "Other" needs a short explanation. */
export const SHORTAGE_OTHER_NOTE_MIN = 5;

/** Employee's shortage report, kept separate from the transfer note and the manager's investigation. */
export interface ShortageReport {
  reason: ShortageReason;
  note: string;
  by: string;
  locationName: string;
  at: string;
  codes: string[];
  dispatched: number;
  received: number;
  missing: number;
}

export const INVESTIGATION_NOTE_MIN = 10;
export const INVESTIGATION_NOTE_MAX = 500;

/** Where the piece ends up: the transfer's source, its destination, or a location the manager picks. */
export type OutcomePlace = "source" | "destination" | "choose";

interface OutcomeRule {
  label: string;
  /** One-line explanation shown under the dropdown. */
  help: string;
  /** Resolving outcomes only. */
  effect?: {
    toStatus: "available" | "damaged" | "missing";
    place: OutcomePlace | "recorded";
    /** The piece is physically in hand, so its barcode must be scanned. */
    scan: boolean;
  };
}

const RULES: Record<DiscrepancyOutcome, OutcomeRule> = {
  found_at_source: {
    label: "Found at source location",
    help: "The piece never left the sending location. It goes back into the source's stock.",
    effect: { toStatus: "available", place: "source", scan: true },
  },
  arrived_late: {
    label: "Arrived later at destination",
    help: "The piece reached the destination after the receipt was closed. It is received into the destination's stock.",
    effect: { toStatus: "available", place: "destination", scan: true },
  },
  found_elsewhere: {
    label: "Found at another location",
    help: "The piece turned up at a different store or godown. It is added to that location's stock.",
    effect: { toStatus: "available", place: "choose", scan: true },
  },
  damaged: {
    label: "Damaged",
    help: "The piece was found but is damaged. It is recorded as damaged where it is now, not as sellable stock.",
    effect: { toStatus: "damaged", place: "choose", scan: true },
  },
  lost: {
    label: "Confirmed missing or lost",
    help: "The piece could not be found after a full search. It is written off as missing. A later stock count can restore it if it turns up.",
    effect: { toStatus: "missing", place: "recorded", scan: false },
  },
  investigating: {
    label: "Still investigating",
    help: "Save what you have found so far. No stock changes until you record a final result.",
  },
  other: {
    label: "Other",
    help: "Describe the result in the notes. No stock changes. Use a stock correction once the piece's whereabouts are confirmed.",
  },
};

export function outcomeLabel(outcome: DiscrepancyOutcome): string {
  return RULES[outcome].label;
}

export function outcomeHelp(outcome: DiscrepancyOutcome): string {
  return RULES[outcome].help;
}

export function outcomeEffect(outcome: DiscrepancyOutcome) {
  return RULES[outcome].effect ?? null;
}

export function isDiscrepancyOutcome(value: unknown): value is DiscrepancyOutcome {
  return typeof value === "string" && (DISCREPANCY_OUTCOMES as readonly string[]).includes(value);
}

export function isResolvingOutcome(value: unknown): value is ResolvingOutcome {
  return typeof value === "string" && (RESOLVING_OUTCOMES as readonly string[]).includes(value);
}

/** Business wording for item statuses on this page. */
export const PIECE_STATUS_TEXT: Record<string, string> = {
  available: "In stock (available)",
  reserved: "Reserved",
  in_transit: "In transit",
  sold: "Sold",
  rented: "Rented",
  stitching: "At stitching",
  damaged: "Damaged",
  returned: "Returned",
  missing: "Written off as missing",
};

export interface DiscrepancyResolution {
  code: string;
  outcome: ResolvingOutcome;
  fromStatus: string;
  toStatus: string;
  locationName: string;
  note: string;
  by: string;
  at: string;
}

export interface DiscrepancyFacts {
  status: string;
  shortCodes: readonly string[];
  excessCodes: readonly string[];
  differenceReview: { by: string; at: string } | null;
  resolutions: readonly Pick<DiscrepancyResolution, "code" | "by" | "at">[];
}

export type DiscrepancyStage = "none" | "review_pending" | "resolution_pending" | "resolved";

export interface DiscrepancyProgress {
  stage: DiscrepancyStage;
  reported: number;
  unexpected: number;
  /** Missing barcodes that still have no stock resolution. */
  unresolved: string[];
  reviewed: boolean;
  resolved: boolean;
  /** Last resolution, which closes the discrepancy. */
  resolvedBy: string;
  resolvedAt: string | null;
}

/** Where a transfer's discrepancy stands. A completed receipt is not a resolved shortage. */
export function discrepancyProgress(t: DiscrepancyFacts): DiscrepancyProgress {
  const reported = t.shortCodes.length;
  const unexpected = t.excessCodes.length;
  const done = new Set(t.resolutions.map(({ code }) => code));
  const unresolved = t.shortCodes.filter((code) => !done.has(code));
  const reviewed = Boolean(t.differenceReview);
  const base = { reported, unexpected, unresolved, reviewed, resolvedBy: "", resolvedAt: null };
  if (t.status !== "received" || (!reported && !unexpected)) return { ...base, stage: "none", resolved: false };
  // Unexpected pieces have no stock to correct: reviewing them resolves them.
  const resolved = reviewed && !unresolved.length;
  const last = [...t.resolutions].sort((a, b) => a.at.localeCompare(b.at)).at(-1);
  const closing = resolved ? (last && (!t.differenceReview || last.at >= t.differenceReview.at) ? last : t.differenceReview) : null;
  return {
    ...base,
    stage: resolved ? "resolved" : reviewed ? "resolution_pending" : "review_pending",
    resolved,
    resolvedBy: closing?.by ?? "",
    resolvedAt: closing?.at ?? null,
  };
}

export const DISCREPANCY_STAGE_TEXT: Record<DiscrepancyStage, string> = {
  none: "",
  review_pending: "Discrepancy review pending",
  resolution_pending: "Stock resolution pending",
  resolved: "Discrepancy resolved",
};

/** "Received with shortages" for a received transfer with missing pieces; otherwise null. */
export function receivedStatusLabel(t: Pick<DiscrepancyFacts, "status" | "shortCodes" | "excessCodes">): string | null {
  if (t.status !== "received") return null;
  if (t.shortCodes.length) return "Received with shortages";
  if (t.excessCodes.length) return "Received with differences";
  return null;
}

export interface Impact {
  current: string;
  proposed: string;
  stock: string;
}

interface ImpactPiece {
  statusText: string;
  locationName: string;
  heldByTransfer: boolean;
}

/** Plain-language preview of what a resolution does to the piece's stock record. */
export function describeImpact(outcome: DiscrepancyOutcome, piece: ImpactPiece | undefined, target: { name: string } | undefined, recorded: string): Impact | null {
  if (!piece) return null;
  const current = `${piece.statusText} · recorded at ${piece.locationName || recorded}${piece.heldByTransfer ? " (not counted in any location's stock)" : ""}`;
  const effect = outcomeEffect(outcome);
  if (!effect) return { current, proposed: "No change", stock: "No stock changes. The discrepancy stays open until a final result is recorded." };
  if (!target) return { current, proposed: "Choose a location", stock: "" };
  if (effect.toStatus === "available") return { current, proposed: `In stock (available) at ${target.name}`, stock: `+1 sellable piece at ${target.name}.` };
  if (effect.toStatus === "damaged") return { current, proposed: `Damaged at ${target.name}`, stock: `+1 damaged piece at ${target.name}. It is not available to sell.` };
  return {
    current, proposed: `Written off as missing (record kept at ${target.name})`,
    stock: `No location gains stock. If the piece turns up, a stock count at ${target.name} restores it.`,
  };
}
