/**
 * Shop Manager Home: shapes and pure rules shared by the service and the
 * client (no Mongoose imports). One store, sales only: never cost or margin.
 */
import type { PlaceType } from "./godownHome";

export interface ShopPlace {
  id: string;
  code: string;
  name: string;
  type: PlaceType | null;
}

/** Steps a stock request goes through, in order. */
export const REQUEST_STEPS = ["Requested", "Approved", "Sent", "Received"] as const;

export interface ShopTransfer {
  id: string;
  ref: string;
  from: ShopPlace;
  status: "requested" | "approved" | "in_transit";
  /** Requested pieces, or the pieces actually sent once it is on the way. */
  pieces: number;
  products: number;
  /** Pieces already scanned in at this shop. */
  received: number;
  /** When it was requested, approved or sent (the current step's time). */
  since: string;
  by: string;
}

export interface ShopBill {
  id: string;
  number: string;
  customer: string;
  /** Grand total in paise. */
  amount: number;
  at: string;
}

export interface ShopCounter {
  /** Sold (closed or paid) today and yesterday, in paise. */
  today: number;
  yesterday: number;
  /** Bills started today, cancelled ones left out. */
  bills: number;
  /** Today's sales per salesperson, highest first. */
  staff: { name: string; bills: number; amount: number }[];
  waiting: { total: number; rows: ShopBill[] };
  includesSample: boolean;
}

export interface ShopCount {
  id: string;
  ref: string;
  differences: number;
  detail: string;
  since: string;
}

export interface ShopHomeData {
  generatedAt: string;
  location: ShopPlace | null;
  /** The godown this shop usually gets stock from (for the picture). */
  source: ShopPlace | null;
  available: number | null;
  /** Pieces sent to this shop and not scanned in yet. */
  arriving: number;
  incoming: { total: number; rows: ShopTransfer[] } | null;
  requests: { total: number; rows: ShopTransfer[] } | null;
  counter: ShopCounter | null;
  counts: { total: number; rows: ShopCount[] } | null;
}

export type ShopStart = "receive" | "counts" | null;

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Index of the step a request is waiting on (Approved, Sent or Received). */
export function currentStep(status: ShopTransfer["status"]): number {
  return { requested: 1, approved: 2, in_transit: 3 }[status];
}

export const STEP_NOTE: Record<ShopTransfer["status"], string> = {
  requested: "Waiting for approval",
  approved: "Approved · the godown is picking",
  in_transit: "On the way",
};

/** Receiving comes first (stock at the door), then counts that need a decision. */
export function shopStart(home: ShopHomeData): ShopStart {
  if (home.incoming?.total) return "receive";
  if (home.counts?.total) return "counts";
  return null;
}

export function salesChange(counter: ShopCounter): number | null {
  if (!counter.yesterday) return null;
  return Math.round(((counter.today - counter.yesterday) / counter.yesterday) * 100);
}

export function shopSummary(home: ShopHomeData, formatAmount: (paise: number) => string): { lead: string; rest: string } {
  const parts = [
    home.requests?.total ? plural(home.requests.total, "request") + " in progress" : "",
    home.counter ? formatAmount(home.counter.today) + " sold today" : "",
  ].filter(Boolean);
  const lead = home.arriving ? plural(home.arriving, "piece") + " arriving" : parts.shift();
  if (!lead) return { lead: "All quiet.", rest: "" };
  return { lead, rest: parts.length ? "· " + parts.join(" · ") + "." : "." };
}
