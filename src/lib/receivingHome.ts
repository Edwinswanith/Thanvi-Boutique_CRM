/**
 * Godown 1 (receiving) Home: shapes and pure rules shared by the service and
 * the client (no Mongoose imports). Every number comes from the server.
 */
import type { PlaceType } from "./godownHome";

/** On the road this many days or more is flagged late. */
export const RECEIVING_LATE_DAYS = 2;

export interface ReceivingPlace {
  id: string;
  code: string;
  name: string;
  type: PlaceType | null;
}

export interface TodayReceipt {
  ref: string;
  product: string;
  vendor: string;
  pieces: number;
  at: string;
}

export interface UnshelvedProduct {
  productId: string;
  name: string;
  sku: string;
  pieces: number;
}

export interface ReceivingTransfer {
  id: string;
  ref: string;
  from: ReceivingPlace;
  to: ReceivingPlace;
  /** Planned or requested pieces; null when pieces are chosen by scanning. */
  pieces: number | null;
  /** Pieces already scanned in at the other end (on the way / incoming). */
  received: number;
  kind: "request" | "planned" | "scan";
  /** When it was started (to send) or dispatched (on the way, incoming). */
  since: string;
  by: string;
}

export interface ReceivingHomeData {
  generatedAt: string;
  location: ReceivingPlace | null;
  /** Where stock usually goes next: where it is on the way to, else the next godown. */
  nextStop: ReceivingPlace | null;
  available: number | null;
  receipts: TodayReceipt[];
  unshelved: { total: number; products: UnshelvedProduct[] } | null;
  send: { total: number; rows: ReceivingTransfer[] } | null;
  /** Open shipments, their total outstanding pieces, and the oldest preview rows. */
  onTheWay: { total: number; pieces: number; rows: ReceivingTransfer[] } | null;
  /** Stock coming back to this godown (returns); null when the role cannot receive. */
  incoming: { total: number; rows: ReceivingTransfer[] } | null;
}

export type ReceivingStart = "incoming" | "send" | "shelve" | "receive";

const DAY_MS = 86_400_000;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export const receiptPieces = (home: ReceivingHomeData) => home.receipts.reduce((total, receipt) => total + receipt.pieces, 0);

export function piecesOnTheWay(home: ReceivingHomeData): number {
  return home.onTheWay?.pieces ?? 0;
}

export function isLate(since: string, now: number): boolean {
  return now - Date.parse(since) >= RECEIVING_LATE_DAYS * DAY_MS;
}

export function daysOnRoad(since: string, now: number): number {
  return Math.floor(Math.max(0, now - Date.parse(since)) / DAY_MS);
}

/**
 * One job to start with: stock arriving at the door first, then a transfer
 * someone is waiting for, then pieces with no bin, otherwise receiving.
 */
export function receivingStart(home: ReceivingHomeData): ReceivingStart {
  if (home.incoming?.total) return "incoming";
  if (home.send?.total) return "send";
  if (home.unshelved?.total) return "shelve";
  return "receive";
}

export function receivingSummary(home: ReceivingHomeData): string {
  const pieces = receiptPieces(home);
  const parts = [
    home.incoming?.total ? `${plural(home.incoming.total, "transfer")} arriving` : "",
    pieces ? `${plural(pieces, "piece")} received today in ${plural(home.receipts.length, "receipt")}` : "",
    home.unshelved?.total ? `${plural(home.unshelved.total, "piece")} ${home.unshelved.total === 1 ? "needs" : "need"} a bin` : "",
    home.send?.total ? `${plural(home.send.total, "transfer")} to send` : "",
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") + "." : "Nothing received yet today. Receive the first vendor delivery when it arrives.";
}
