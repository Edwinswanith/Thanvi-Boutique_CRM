/**
 * Piece status wording and label-reprint eligibility. Client-safe (no Mongoose):
 * the product workspace, the labels page and the reprint service share these.
 */
import type { ItemStatus } from "@/models/Item";
import { LABELS_PER_SHEET } from "./code39";

/** Pieces physically held at a location: only these may have a tag reprinted. */
export const REPRINTABLE_STATUSES = ["available", "reserved", "damaged", "returned"] as const satisfies readonly ItemStatus[];

export function isReprintable(status: string): boolean {
  return (REPRINTABLE_STATUSES as readonly string[]).includes(status);
}

export const STATUS_LABEL: Record<ItemStatus, string> = {
  available: "Available",
  reserved: "On hold",
  in_transit: "In transit",
  sold: "Sold",
  rented: "Rented",
  stitching: "At stitching",
  damaged: "Damaged",
  returned: "Returned",
  missing: "Missing",
};

/** Why a piece cannot have its label reprinted, in plain words. */
export function reprintBlockReason(status: string): string {
  if (isReprintable(status)) return "";
  if (status === "sold") return "Sold pieces are with the customer.";
  if (status === "missing") return "Missing pieces cannot be relabelled until a stock count finds them.";
  if (status === "in_transit") return "Reprint after the piece is received at its destination.";
  return `Pieces that are ${STATUS_LABEL[status as ItemStatus]?.toLowerCase() ?? status} are not at a location.`;
}

/** One printable sheet. */
export const MAX_REPRINT_LABELS = LABELS_PER_SHEET;
