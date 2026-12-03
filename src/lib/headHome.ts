/**
 * Manager Head Home: shapes and pure rules shared by the service and the client
 * (no Mongoose imports). Every number comes from the server.
 */
import type { PlaceType } from "./godownHome";

/** A transfer on the road, or approved and not sent, this many days or more is flagged. */
export const LATE_AFTER_DAYS = 2;

export interface HeadPlace {
  id: string;
  code: string;
  name: string;
  type: PlaceType | null;
}

export interface HeadLocation extends HeadPlace {
  available: number;
  arriving: number;
  /** Sales today in paise; null when the location does not sell or the role cannot see sales. */
  salesToday: number | null;
}

export interface HeadTransferAlert {
  id: string;
  ref: string;
  from: HeadPlace;
  to: HeadPlace;
  pieces: number;
  /** When it left (on the road) or was approved (not sent). */
  since: string;
}

export interface HeadDecision {
  id: string;
  ref: string;
  kind: "request" | "missing" | "count" | "receive" | "bill";
  from: HeadPlace | null;
  to: HeadPlace | null;
  /** Count location for stock counts. */
  at: HeadPlace | null;
  /** When the decision started waiting (requested, received, counted, dispatched). */
  since: string;
  /** request: pieces asked; missing: unresolved missing pieces; count: differences; receive: pieces awaiting receipt. */
  amount: number;
  products: number;
  /** request only: pieces the source can supply now, line by line (null when unknown). */
  available: number | null;
  /** One plain line of detail (reason, reporter, product names). */
  detail: string;
  /** receive only: the employee may receive it (otherwise it is shown to monitor). */
  canAct: boolean;
}

export interface HeadQueue {
  total: number;
  rows: HeadDecision[];
}

export interface HeadSales {
  today: number;
  yesterday: number;
  week: number;
  previousWeek: number;
  byLocation: { id: string; name: string; type: PlaceType | null; amount: number }[];
  /** Demo invoices are mixed in (seeded sample data). */
  includesSample: boolean;
}

export interface HeadHomeData {
  /** Server time the data was read; waiting times are measured from it. */
  generatedAt: string;
  focus: HeadPlace | null;
  locations: HeadLocation[];
  onTheRoad: HeadTransferAlert[];
  notSent: HeadTransferAlert[];
  requests: HeadQueue | null;
  missing: HeadQueue | null;
  counts: HeadQueue | null;
  /** Owner only: vendor bills for deliveries received without a cost price. */
  bills: HeadQueue | null;
  /** Stock arriving where this role receives or monitors (E-Commerce today). */
  receiving: HeadQueue | null;
  /** WEB stock is waiting and nobody is assigned to receive it (shown to roles that manage roles). */
  webReceivingUnassigned: boolean;
  sales: HeadSales | null;
  /** Test-checkout website orders; null when there are none or the role cannot see orders. */
  orders: { confirmed: number; pending: number; paid: number } | null;
}

export type HeadQueueKey = "requests" | "missing" | "bills" | "counts" | "receiving";
export const HEAD_QUEUES: readonly HeadQueueKey[] = ["requests", "missing", "bills", "counts", "receiving"];

const DAY_MS = 86_400_000;
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function daysSince(iso: string, now = Date.now()): number {
  return Math.max(0, (now - Date.parse(iso)) / DAY_MS);
}

export function isLate(iso: string, now = Date.now()): boolean {
  return daysSince(iso, now) >= LATE_AFTER_DAYS;
}

/** Compact elapsed time since the decision entered the queue. */
export function waitingLabel(iso: string, now = Date.now()): string {
  const minutes = Math.floor((now - Date.parse(iso)) / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min waiting`;
  const hours = Math.floor(minutes / 60);
  if (hours >= 24) return `${plural(Math.floor(hours / 24), "day")} waiting`;
  const remaining = minutes % 60;
  return `${hours} h${remaining ? ` ${remaining} min` : ""} waiting`;
}

/** The decision that has waited longest, across every queue. */
export function oldestDecision(home: HeadHomeData): { queue: HeadQueueKey; decision: HeadDecision } | null {
  const all = HEAD_QUEUES.flatMap((queue) => (home[queue]?.rows ?? [])
    .filter((decision) => decision.kind !== "receive" || decision.canAct)
    .map((decision) => ({ queue, decision })));
  return all.sort((a, b) => Date.parse(a.decision.since) - Date.parse(b.decision.since))[0] ?? null;
}

const QUEUE_NOUN: Record<HeadQueueKey, string> = {
  requests: "request", missing: "missing-piece review", bills: "vendor bill", counts: "stock count", receiving: "receipt",
};

export function headSummary(home: HeadHomeData, now = Date.now()): { lead: string; rest: string } {
  const parts = HEAD_QUEUES.flatMap((queue) => {
    const total = queue === "receiving"
      ? home.receiving?.rows.filter((row) => row.canAct).length ?? 0
      : home[queue]?.total ?? 0;
    return total ? [plural(total, QUEUE_NOUN[queue])] : [];
  });
  const total = HEAD_QUEUES.reduce((sum, queue) => sum + (queue === "receiving"
    ? home.receiving?.rows.filter((row) => row.canAct).length ?? 0
    : home[queue]?.total ?? 0), 0);
  if (!total) return { lead: "Nothing needs your decision.", rest: "All locations are on track." };
  const oldest = oldestDecision(home);
  const days = oldest ? Math.floor(daysSince(oldest.decision.since, now)) : 0;
  return {
    lead: `${plural(total, "decision")} waiting:`,
    rest: parts.join(", ") + (days >= LATE_AFTER_DAYS ? `. Oldest has waited ${plural(days, "day")}.` : "."),
  };
}

/**
 * Problems AT a place, not merely involving it: a late transfer arriving there,
 * approved stock it has not sent, and its own stock count differences.
 */
export function problemsAt(home: HeadHomeData, locationId: string, now = Date.now()): number {
  return home.onTheRoad.filter((alert) => alert.to.id === locationId && isLate(alert.since, now)).length
    + home.notSent.filter((alert) => alert.from.id === locationId && isLate(alert.since, now)).length
    + (home.counts?.rows ?? []).filter((count) => count.at?.id === locationId).length;
}

export function pctChange(current: number, previous: number): number | null {
  return previous > 0 ? Math.round(((current - previous) / previous) * 100) : null;
}

/** Owner-only money panels on the Owner Home (all figures in paise). */
export interface OwnerMoney {
  /** Gross margin over the last 30 days; `coveredPct` = share of sales with a known cost price. */
  margin: { pct: number; coveredPct: number } | null;
  forecast: { total: number; low: number; high: number; confidence: "low" | "medium" | "high"; basisDays: number };
  dues: { pending: number; overdue: number; overdueBills: number; drafts: number; paidLast30: number; top: { name: string; pending: number }[]; includesSample: boolean } | null;
}

/** Estimated height of a decision card, in table rows: its header and footer plus the rows it shows (at most 3). */
export const decisionWeight = (rows: number) => 1.5 + Math.min(3, rows);

/**
 * Splits cards into two columns so they stack without holes: each card (in
 * priority order) goes to the column that is shorter so far.
 */
export function packColumns<T extends { weight: number }>(cards: T[]): [T[], T[]] {
  const columns: [T[], T[]] = [[], []];
  const height = [0, 0];
  for (const card of cards) {
    const side = height[1] < height[0] ? 1 : 0;
    columns[side].push(card);
    height[side] += card.weight;
  }
  return columns;
}
