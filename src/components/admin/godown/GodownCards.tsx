import Link from "next/link";
import type { ReactNode } from "react";
import type { GodownLane, GodownLaneKey, GodownNextAction, GodownTask } from "@/lib/godownHome";
import { Count } from "./Count";

function Pill({ tone, children }: { tone: "ok" | "wait" | "bad" | "plain"; children: ReactNode }) {
  const style = { ok: "bg-leaf-wash text-leaf", wait: "bg-gold-wash text-ink", bad: "bg-madder-wash text-madder", plain: "bg-ink/5 text-ink-soft" }[tone];
  return <span className={`inline-block rounded px-2 py-0.5 text-xs font-semibold ${style}`}>{children}</span>;
}

function Arrow() {
  return <svg width="14" height="12" viewBox="0 0 18 14" aria-hidden="true" className="flex-none text-gold"><path d="M1 7h14M10 2l5 5-5 5" fill="none" stroke="currentColor" strokeWidth="2.4" /></svg>;
}

function status(task: GodownTask, lane: GodownLaneKey) {
  if (lane === "arriving") return task.received ? <Pill tone="wait">{task.received} of {task.pieces} scanned</Pill> : <Pill tone="wait">On the way</Pill>;
  if (lane === "requests") return task.issue ? <Pill tone="bad">Pieces not kept aside · check stock</Pill> : <Pill tone="ok">Pieces kept aside</Pill>;
  if (task.issue) return <Pill tone="bad">Plan needs fixing</Pill>;
  return task.planned ? <Pill tone="plain">Planned</Pill> : <Pill tone="plain">Choose pieces by scanning</Pill>;
}

function TaskRow({ task, lane }: { task: GodownTask; lane: GodownLaneKey }) {
  const progress = lane === "arriving" && task.received > 0 && task.pieces ? task.received / task.pieces : null;
  return (
    <li>
      <Link href={"/admin/transfers/" + task.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 px-4 py-2.5 transition-colors hover:bg-paper">
        <span className="flex min-w-0 flex-wrap items-center gap-1.5 font-semibold">
          {lane === "arriving" && <span>{task.from.name}</span>}<Arrow /><span>{task.to.name}</span>
        </span>
        <span className="code whitespace-nowrap text-right font-semibold">{task.pieces === null ? "Scan" : `${task.pieces} pcs`}</span>
        <span className="col-span-2 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-ink-soft">
          <span className="code">{task.ref}</span> · {status(task, lane)}
        </span>
        {progress !== null && (
          <span className="col-span-2 mt-1 block h-1.5 overflow-hidden rounded-full bg-line" role="progressbar" aria-valuemin={0} aria-valuemax={task.pieces ?? 0} aria-valuenow={task.received} aria-label={`${task.ref} receiving progress`}>
            <span className="gd-progress block h-full rounded-full bg-leaf" style={{ width: `${Math.round(progress * 100)}%` }} />
          </span>
        )}
      </Link>
    </li>
  );
}

const CARDS: Record<GodownLaneKey, { title: string; side: string; what: string; empty: string; action: string; tint: string; icon: ReactNode }> = {
  arriving: {
    title: "Arriving", side: "Coming into this godown", what: "Stock sent to you. Open it and scan each piece to receive it.",
    empty: "Nothing on the way.", action: "Incoming transfers", tint: "bg-ink/5 text-ink",
    icon: <path d="M12 3v10M8 9l4 4 4-4M4 13v6h16v-6" />,
  },
  requests: {
    title: "Shop requests", side: "Going out · asked by a shop", what: "Approved by Manager Head. The pieces are kept aside for the shop.",
    empty: "No approved shop requests.", action: "Requests to send", tint: "bg-maroon-wash text-maroon",
    icon: <path d="M4 9h16l-1.5-4h-13zM5 9v11h14V9M10 20v-5h4v5" />,
  },
  direct: {
    title: "Direct transfers", side: "Going out · started here", what: "Sent from this godown without a shop request.",
    empty: "No direct transfers. Use Send stock to start one.", action: "Direct transfers", tint: "bg-gold-wash text-gold",
    icon: <path d="M3 7h11v9H3zM14 10h4l3 3v3h-7M7 19a2 2 0 1 0 0-.1M17 19a2 2 0 1 0 0-.1" />,
  },
};

export function GodownCard({ lane, data, next, href }: { lane: GodownLaneKey; data: GodownLane; next: GodownNextAction | null; href: string }) {
  const copy = CARDS[lane];
  const id = "gd-card-" + lane;
  const starts = next?.lane === lane;
  return (
    <section aria-labelledby={id} className={`relative flex flex-col rounded-xl border bg-card transition-shadow ${starts ? "border-gold-bright shadow-[0_0_0_3px_var(--gold-wash)]" : "border-line"}`}>
      {starts && <span className="gd-start absolute -top-3 left-4 rounded bg-gold-bright px-2 py-0.5 text-xs font-bold text-ink" title={next?.text}>Start here</span>}
      <div className="flex items-center gap-3 px-4 pt-4 pb-2">
        <span className={`grid size-11 flex-none place-items-center rounded-xl ${copy.tint}`}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">{copy.icon}</svg>
        </span>
        <div className="min-w-0">
          <h2 id={id} className="display text-lg leading-tight">{copy.title}</h2>
          <p className="text-xs text-ink-soft">{copy.side}</p>
        </div>
        <span className="code ml-auto text-3xl font-semibold" aria-label={`${data.total} transfers`}><Count value={data.total} /></span>
      </div>
      <p className="px-4 pb-3 text-sm text-ink-soft">{copy.what}</p>
      {data.rows.length > 0
        ? <ul className="divide-y divide-line border-t border-line text-sm">{data.rows.map((task) => <TaskRow key={task.id} task={task} lane={lane} />)}</ul>
        : <p className="border-t border-line px-4 py-4 text-sm text-ink-soft"><Pill tone="ok">All clear</Pill> {copy.empty}</p>}
      <div className="mt-auto p-4">
        <Link href={href} className={`btn w-full justify-between py-2.5 ${lane === "arriving" ? "btn-primary" : "btn-ghost"}`}>
          {data.total > data.rows.length ? `${copy.action} (all ${data.total})` : copy.action}<span aria-hidden="true">→</span>
        </Link>
      </div>
    </section>
  );
}
