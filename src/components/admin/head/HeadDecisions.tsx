import Link from "next/link";
import type { ReactNode } from "react";
import { isLate, plural, waitingLabel, type HeadDecision, type HeadQueue, type HeadQueueKey } from "@/lib/headHome";
import { formatStepTime } from "@/lib/transferTimeline";
import { PlaceIcon } from "./PlaceIcon";

const ROWS = 3;

function Pill({ tone, children }: { tone: "ok" | "wait" | "bad" | "plain" | "transit"; children: ReactNode }) {
  const style = { ok: "bg-leaf-wash text-leaf", wait: "bg-gold-wash text-ink", bad: "bg-madder-wash text-madder", plain: "bg-ink/5 text-ink-soft", transit: "bg-ink text-gold-bright" }[tone];
  return <span className={`inline-block whitespace-nowrap rounded px-2 py-0.5 text-xs font-semibold ${style}`}>{children}</span>;
}

function Route({ decision }: { decision: HeadDecision }) {
  if (decision.kind === "bill") return <span className="font-semibold">{decision.at?.name}</span>;
  if (decision.at) return <span className="flex items-center gap-1.5 font-semibold"><PlaceIcon type="godown" />{decision.at.name}</span>;
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-1.5 font-semibold">
      {decision.from?.name}
      <svg width="14" height="12" viewBox="0 0 18 14" aria-hidden="true" className="flex-none text-gold"><path d="M1 7h14M10 2l5 5-5 5" fill="none" stroke="currentColor" strokeWidth="2.4" /></svg>
      {decision.to?.name}
    </span>
  );
}

function Amount({ decision }: { decision: HeadDecision }) {
  const n = decision.amount;
  if (decision.kind === "request") return <>{<b className="code">{n}</b>} {n === 1 ? "piece" : "pieces"} · {plural(decision.products, "product")}</>;
  if (decision.kind === "missing") return n ? <><b className="code text-madder">{n}</b> {n === 1 ? "piece" : "pieces"} missing</> : <>Differences to review</>;
  if (decision.kind === "bill") return <><b className="code">{n}</b> {n === 1 ? "piece" : "pieces"} received, no amount yet</>;
  if (decision.kind === "count") return <><b className="code">{n}</b> {n === 1 ? "difference" : "differences"}</>;
  return <><b className="code">{n}</b> {n === 1 ? "piece" : "pieces"} awaiting receipt</>;
}

function supplyPill(decision: HeadDecision) {
  if (decision.kind !== "request" || decision.available === null) return null;
  const source = decision.from?.name ?? "The godown";
  return decision.available >= decision.amount
    ? <Pill tone="ok">{source} has all {decision.amount}</Pill>
    : <Pill tone="bad">{source} has {decision.available} of {decision.amount}</Pill>;
}

const ACTION: Record<HeadDecision["kind"], string> = { request: "Review request", missing: "Review", count: "Review count", receive: "Receive transfer", bill: "Enter amount" };

function Row({ decision, start, now }: { decision: HeadDecision; start: boolean; now: number }) {
  const href = decision.kind === "count" ? "/admin/inventory/counts/" + decision.id
    : decision.kind === "bill" ? "/admin/payables?status=draft" : "/admin/transfers/" + decision.id;
  const short = decision.kind === "request" && decision.available !== null && decision.available < decision.amount;
  const action = decision.kind === "receive" && !decision.canAct ? "View incoming transfer" : ACTION[decision.kind];
  return (
    <li>
      <Link href={href} className={`grid gap-x-3 gap-y-1.5 px-4 py-3 text-sm transition-colors hover:bg-gold-wash/35 sm:grid-cols-[minmax(0,1fr)_auto] ${start ? "bg-gold-wash/40" : ""}`}>
        <Route decision={decision} />
        <span className="btn btn-primary order-last px-3 py-2 text-sm sm:order-none sm:row-span-2">{action}</span>
        <span><Amount decision={decision} /></span>
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-soft sm:col-span-2">
          <span className="code">{decision.ref}</span>
          {decision.kind === "receive"
            ? <Pill tone="transit">In transit</Pill>
            : (
              <time dateTime={decision.since} title={`Since ${formatStepTime(decision.since)} IST`}>
                <Pill tone={isLate(decision.since, now) ? "wait" : "plain"}>{waitingLabel(decision.since, now)}</Pill>
              </time>
            )}
          {supplyPill(decision)}
          {decision.detail && <span className="break-words">{decision.detail}</span>}
        </span>
        {short && (
          <span className="rounded bg-madder-wash px-2 py-1.5 text-xs text-madder sm:col-span-2">
            Approval will fail until {decision.amount - (decision.available ?? 0)} more pieces reach {decision.from?.name}. Wait for stock, or reject it so the shop can ask again.
          </span>
        )}
      </Link>
    </li>
  );
}

export const HEAD_CARDS: Record<HeadQueueKey, { title: string; sub: string; empty: string; all: string; tint: string; icon: ReactNode }> = {
  requests: {
    title: "Approve shop requests", sub: "Newest requests first", empty: "No requests waiting.", all: "/admin/transfers?queue=tasks",
    tint: "bg-maroon-wash text-maroon", icon: <path d="M4 9h16l-1.5-4h-13zM5 9v11h14V9M10 20v-5h4v5" />,
  },
  missing: {
    title: "Missing pieces", sub: "Transfers that arrived short", empty: "No missing pieces to review.", all: "/admin/transfers?queue=differences",
    tint: "bg-madder-wash text-madder", icon: <path d="M12 8v5M12 16.5v.5M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />,
  },
  bills: {
    title: "Vendor bills need an amount", sub: "Received without a cost price · owner only", empty: "Every vendor bill has an amount.", all: "/admin/payables?status=draft",
    tint: "bg-maroon-wash text-maroon", icon: <path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6" />,
  },
  counts: {
    title: "Stock count differences", sub: "Counts that did not match the system", empty: "No counts to review.", all: "/admin/inventory/counts",
    tint: "bg-gold-wash text-gold", icon: <path d="M9 4h6v3H9zM6 6h3M15 6h3v15H6V6M9 13l2 2 4-4" />,
  },
  receiving: {
    title: "Incoming stock", sub: "Arriving where you receive or watch", empty: "Nothing arriving.", all: "/admin/transfers?queue=incoming",
    tint: "bg-ink/5 text-ink", icon: <path d="M12 3v10M8 9l4 4 4-4M4 13v6h16v-6" />,
  },
};

export function DecisionCard({ queue, data, startId, now, locationId }: { queue: HeadQueueKey; data: HeadQueue; startId: string | null; now: number; locationId?: string }) {
  const card = HEAD_CARDS[queue];
  const id = "hd-card-" + queue;
  const rows = data.rows.slice(0, ROWS);
  const starts = rows.some((row) => row.id === startId);
  const all = locationId ? card.all + (card.all.includes("?") ? "&" : "?") + "location=" + encodeURIComponent(locationId) : card.all;
  return (
    <section aria-labelledby={id} className={`relative flex flex-col rounded-xl border bg-card ${starts ? "border-gold-bright shadow-[0_0_0_3px_var(--gold-wash)]" : "border-line"}`}>
      {starts && <span className="hd-start absolute -top-3 left-4 rounded bg-gold-bright px-2 py-0.5 text-xs font-bold text-ink">Start here · oldest</span>}
      <div className="flex items-center gap-3 px-4 pt-4 pb-3">
        <span className={`grid size-10 flex-none place-items-center rounded-xl ${card.tint}`}>
          <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">{card.icon}</svg>
        </span>
        <div className="min-w-0">
          <h3 id={id} className="display text-lg leading-tight">{card.title}</h3>
          <p className="text-xs text-ink-soft">{card.sub}</p>
        </div>
        <span className="code ml-auto text-3xl font-semibold" aria-label={plural(data.total, "item")}>{data.total}</span>
      </div>
      {rows.length
        ? <ul className="divide-y divide-line border-t border-line">{rows.map((row) => <Row key={row.id} decision={row} start={row.id === startId} now={now} />)}</ul>
        : <p className="border-t border-line px-4 py-4 text-sm text-ink-soft"><Pill tone="ok">All clear</Pill> {card.empty}</p>}
      <Link href={all} className="mt-auto block rounded-b-xl border-t border-line bg-paper px-4 py-2.5 text-sm font-semibold underline underline-offset-4">
        {data.total > ROWS ? `See all ${data.total}` : "See all"}
      </Link>
    </section>
  );
}
