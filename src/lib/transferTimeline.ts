import { discrepancyProgress } from "./transferDiscrepancy";

/** Builds the applicable milestones from the transfer state and timestamps. */
export type StepState = "complete" | "current" | "pending" | "stopped" | "skipped";

export interface TimelineInput {
  status: "requested" | "approved" | "in_transit" | "received" | "cancelled";
  direct: boolean;
  rejected: boolean;
  from: { name: string };
  to: { name: string };
  requestedBy: string;
  approvedBy: string;
  dispatchedBy: string;
  receivedBy: string;
  cancelledBy: string;
  createdAt: string;
  approvedAt: string | null;
  dispatchedAt: string | null;
  receivedAt: string | null;
  cancelledAt: string | null;
  shortCodes: string[];
  /** Discrepancy facts; absent on callers that predate discrepancy tracking. */
  excessCodes?: string[];
  items?: { code: string; received: boolean }[];
  differenceReview?: { by: string; at: string } | null;
  resolutions?: { code: string; by: string; at: string }[];
}

export interface TimelineStep {
  key: "created" | "approved" | "dispatched" | "received" | "review" | "resolved" | "cancelled";
  title: string;
  state: StepState;
  who: string;
  at: string | null;
  /** Shown instead of who/when when the step has not happened. */
  detail: string;
  /** Tag on the current step: "Current stage", or "In progress" for a partial receipt. */
  badge: string | null;
}

export interface Timeline {
  steps: TimelineStep[];
  completed: number;
  total: number;
}

const STATUS_ORDER = { requested: 1, approved: 2, in_transit: 3, received: 4 } as const;

export function buildTimeline(t: TimelineInput): Timeline {
  const { status } = t;
  const partlyReceived = status === "in_transit" && !!t.receivedAt;
  const base = [
    { key: "created", title: t.direct ? "Created" : "Requested", who: t.requestedBy, at: t.createdAt, reachedAt: "requested", waiting: "" },
    ...(!t.direct ? [{
      key: "approved", title: "Approved", who: t.approvedBy, at: t.approvedAt, reachedAt: "approved",
      waiting: "Awaiting approval at " + t.from.name,
    }] as const : []),
    {
      key: "dispatched", title: "Dispatched", who: t.dispatchedBy, at: t.dispatchedAt, reachedAt: "in_transit",
      waiting: "Awaiting dispatch from " + t.from.name,
    },
    {
      key: "received", title: t.shortCodes.length ? "Received with shortages" : "Received",
      who: t.receivedBy, at: t.receivedAt, reachedAt: "received",
      waiting: partlyReceived ? `Partly received at ${t.to.name}. More pieces to confirm.` : "Awaiting receipt at " + t.to.name,
    },
  ] as const;
  const cancelled = status === "cancelled";
  // A cancelled transfer finished every stage it has a timestamp for.
  const completed = cancelled ? base.filter((step) => step.at).length
    : base.filter((step) => STATUS_ORDER[step.reachedAt] <= STATUS_ORDER[status]).length;
  const steps: TimelineStep[] = base.map(({ key, title, who, at, waiting }, i) => {
    const step = { key, title, who, at };
    if (i < completed) return { ...step, state: "complete", detail: "", badge: null };
    if (cancelled) return { ...step, who: "", at: null, state: "skipped", detail: "Not reached", badge: null };
    const current = i === completed;
    return {
      ...step,
      // Partial receipts keep their last receipt time on the current step.
      who: current && step.key === "received" ? step.who : "",
      at: current && step.key === "received" ? step.at : null,
      state: current ? "current" : "pending",
      detail: current ? waiting : "Pending",
      badge: current ? (step.key === "received" && partlyReceived ? "In progress" : "Current stage") : null,
    };
  });
  if (cancelled) {
    steps.splice(completed, 0, {
      key: "cancelled", title: t.rejected ? "Rejected" : "Cancelled", state: "stopped",
      who: t.cancelledBy, at: t.cancelledAt, detail: "", badge: null,
    });
  }
  const discrepancy = discrepancySteps(t);
  if (!discrepancy.length) return { steps, completed, total: base.length };
  const count = t.items?.filter((piece) => piece.received).length ?? 0;
  const receiptDetail = t.items?.length && t.shortCodes.length
    ? `${count} of ${t.items.length} received · ${t.shortCodes.length} reported missing` : "";
  return {
    steps: [...steps.map((step) => step.key === "received" && receiptDetail ? { ...step, detail: receiptDetail } : step), ...discrepancy],
    completed: completed + discrepancy.filter((step) => step.state === "complete").length,
    total: base.length + discrepancy.length,
  };
}

/** A shortage keeps the transfer open until every missing piece has an authorised stock resolution. */
function discrepancySteps(t: TimelineInput): TimelineStep[] {
  const progress = discrepancyProgress({
    status: t.status, shortCodes: t.shortCodes, excessCodes: t.excessCodes ?? [],
    differenceReview: t.differenceReview ?? null, resolutions: t.resolutions ?? [],
  });
  if (progress.stage === "none") return [];
  const review = t.differenceReview;
  const pieces = (n: number) => `${n} ${n === 1 ? "piece" : "pieces"}`;
  const fixed = progress.reported - progress.unresolved.length;
  const reviewStep: TimelineStep = review
    ? { key: "review", title: "Discrepancy review", state: "complete", who: review.by, at: review.at, detail: "", badge: null }
    : {
      key: "review", title: "Discrepancy review", state: "current", who: "", at: null, badge: "Current stage",
      detail: progress.reported ? `${pieces(progress.reported)} missing · awaiting manager review` : "Differences awaiting manager review",
    };
  const resolvedStep: TimelineStep = progress.resolved
    ? { key: "resolved", title: "Resolved", state: "complete", who: progress.resolvedBy, at: progress.resolvedAt, detail: "", badge: null }
    : {
      key: "resolved", title: "Resolved", who: "", at: null,
      state: review ? "current" : "pending", badge: review ? "Current stage" : null,
      detail: review || fixed ? `${fixed} of ${pieces(progress.reported)} resolved · stock correction pending` : "Pending",
    };
  return [reviewStep, resolvedStep];
}

/** "26 Nov 2026 · 12:40 pm" in IST. */
export function formatStepTime(at: string): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true,
  }).formatToParts(new Date(at)).map((part) => [part.type, part.value]));
  return `${parts.day} ${parts.month} ${parts.year} · ${parts.hour}:${parts.minute} ${String(parts.dayPeriod).toLowerCase()}`;
}
