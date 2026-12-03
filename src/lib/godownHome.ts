import type { FulfilmentQueue } from "@/lib/onlineOrders";

/**
 * Godown distribution Home: shapes and pure rules shared by the service and the
 * client (no Mongoose imports). Every number shown comes from the server.
 */
export type PlaceType = "godown" | "store" | "online";

export interface GodownPlace {
  id: string;
  code: string;
  name: string;
  type: PlaceType | null;
}

export interface GodownTask {
  id: string;
  ref: string;
  from: GodownPlace;
  to: GodownPlace;
  /** Pieces on the way (incoming), requested (shop request) or planned (direct). Null for scan-to-select. */
  pieces: number | null;
  /** Incoming only: pieces already scanned in at Godown 2. */
  received: number;
  /** Distinct product lines on a request or plan. */
  products: number;
  /** Shop request only: pieces were kept aside when Manager Head approved. */
  held: boolean;
  /** Direct transfer only: product plan saved (otherwise pieces are chosen by scanning). */
  planned: boolean;
  /** A real exception the employee must sort out before working on this transfer. */
  issue: string | null;
  reason: string | null;
  /** Who sent (incoming), approved (request) or started (direct) it, and when. */
  by: string;
  at: string | null;
}

export interface GodownLane {
  total: number;
  rows: GodownTask[];
}

export interface GodownHomeData {
  location: { id: string; name: string; code: string } | null;
  available: number | null;
  incoming: number | null;
  /** Null when the employee has no permission for that workflow. */
  arriving: GodownLane | null;
  requests: GodownLane | null;
  direct: GodownLane | null;
  onlineOrders?: FulfilmentQueue;
  /** Shops and website, for the picture of where stock goes, with transfers waiting to go to each. */
  destinations: (GodownPlace & { sending: number })[];
}

export type GodownLaneKey = "arriving" | "requests" | "direct";

export const UNHELD_REQUEST =
  "Approved before pieces were kept aside. Stock may have been sold or sent elsewhere; check what is available before picking.";

export interface GodownNextAction {
  lane: GodownLaneKey;
  task: GodownTask;
  text: string;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function piecesOnTheWay(task: GodownTask): number {
  return Math.max(0, (task.pieces ?? 0) - task.received);
}

/**
 * Where the employee should start: stock waiting at the door first, then a
 * transfer that has a problem, then approved shop requests, then direct transfers.
 */
export function nextGodownAction(home: GodownHomeData): GodownNextAction | null {
  const arriving = home.arriving?.rows[0];
  if (arriving) {
    return { lane: "arriving", task: arriving, text: `Start here: receive ${arriving.ref} from ${arriving.from.name}` };
  }
  const problem = (["requests", "direct"] as const).flatMap((lane) =>
    (home[lane]?.rows ?? []).filter((task) => task.issue).map((task) => ({ lane, task })))[0];
  if (problem) return { ...problem, text: `Check ${problem.task.ref} first` };
  const request = home.requests?.rows[0];
  if (request) return { lane: "requests", task: request, text: `Next: send to ${request.to.name}` };
  const direct = home.direct?.rows[0];
  if (direct) return { lane: "direct", task: direct, text: `Next: send to ${direct.to.name}` };
  return null;
}

export function outgoingCount(home: GodownHomeData): number {
  return (home.requests?.total ?? 0) + (home.direct?.total ?? 0);
}

/** One plain sentence for the top of the page. */
export function godownSummary(home: GodownHomeData): string {
  const incoming = home.incoming ?? 0;
  const out = outgoingCount(home);
  const orders = home.onlineOrders?.total ?? 0;
  const parts = [
    incoming > 0 ? `${plural(incoming, "piece")} arriving` : "",
    orders > 0 ? `${plural(orders, "online order")} to fulfil` : "",
    out > 0 ? `${plural(out, "transfer")} to send` : "",
  ].filter(Boolean);
  const where = home.location?.name ?? "your godown";
  return parts.length ? parts.join(" and ") + "." : `All clear at ${where}. Nothing is waiting for you.`;
}
