import Link from "next/link";
import type { ReactNode } from "react";
import { Count } from "@/components/admin/godown/Count";
import { daysOnRoad, isLate, type ReceivingTransfer } from "@/lib/receivingHome";

export function Pill({ tone, children }: { tone: "ok" | "wait" | "bad" | "plain" | "transit"; children: ReactNode }) {
  const style = { ok: "bg-leaf-wash text-leaf", wait: "bg-gold-wash text-ink", bad: "bg-madder-wash text-madder", plain: "bg-ink/5 text-ink-soft", transit: "bg-ink text-gold-bright" }[tone];
  return <span className={`inline-block whitespace-nowrap rounded px-2 py-0.5 text-xs font-semibold ${style}`}>{children}</span>;
}

export const istTime = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" });
const istDate = (iso: string) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export const ICONS = {
  receive: <path d="M12 3v10M8 9l4 4 4-4M4 13v6h16v-6" />,
  bin: <path d="M3 7h18v4H3zM5 11v9h14v-9M10 15h4" />,
  send: <path d="M3 7h11v9H3zM14 10h4l3 3v3h-7M7 19a2 2 0 1 0 0-.1M17 19a2 2 0 1 0 0-.1" />,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
};

interface CardProps {
  id: string;
  step?: string;
  title: string;
  what: string;
  count: number;
  icon: ReactNode;
  tint: string;
  start: boolean;
  startLabel?: string;
  footer: { href: string; label: string; primary?: boolean };
  children: ReactNode;
}

export function WorkCard({ id, step, title, what, count, icon, tint, start, startLabel = "Start here", footer, children }: CardProps) {
  return (
    <section aria-labelledby={id} className={`relative flex flex-col rounded-xl border bg-card ${start ? "border-gold-bright shadow-[0_0_0_3px_var(--gold-wash)]" : "border-line"}`}>
      {start && <span className="hd-start absolute -top-3 left-4 rounded bg-gold-bright px-2 py-0.5 text-xs font-bold text-ink">{startLabel}</span>}
      {step && <p className="px-4 pt-3.5 text-xs font-bold text-ink-soft">{step}</p>}
      <div className={`flex items-center gap-3 px-4 pb-1 ${step ? "pt-1" : "pt-4"}`}>
        <span className={`grid size-10 flex-none place-items-center rounded-xl ${tint}`}>
          <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">{icon}</svg>
        </span>
        <h2 id={id} className="display min-w-0 text-lg leading-tight">{title}</h2>
        <span className="code ml-auto text-3xl font-semibold"><Count value={count} /></span>
      </div>
      <p className="px-4 pb-3 text-sm text-ink-soft">{what}</p>
      {children}
      <div className="mt-auto p-4">
        <Link href={footer.href} className={`btn w-full justify-between py-2.5 ${footer.primary ? "btn-primary" : "btn-ghost"}`}>{footer.label}<span aria-hidden="true">→</span></Link>
      </div>
    </section>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="border-t border-line px-4 py-4 text-sm text-ink-soft"><Pill tone="ok">All clear</Pill> {children}</p>;
}

export function Row({ href, title, right, children }: { href: string; title: ReactNode; right: ReactNode; children: ReactNode }) {
  return (
    <li>
      <Link href={href} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 px-4 py-2.5 text-sm transition-colors hover:bg-gold-wash/35">
        <span className="min-w-0 font-semibold">{title}</span>
        <span className="code whitespace-nowrap text-right font-semibold">{right}</span>
        <span className="col-span-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-soft">{children}</span>
      </Link>
    </li>
  );
}

export function Route({ transfer }: { transfer: ReceivingTransfer }) {
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {transfer.from.name}
      <svg width="14" height="12" viewBox="0 0 18 14" aria-hidden="true" className="flex-none text-gold"><path d="M1 7h14M10 2l5 5-5 5" fill="none" stroke="currentColor" strokeWidth="2.4" /></svg>
      {transfer.to.name}
    </span>
  );
}

const KIND: Record<ReceivingTransfer["kind"], string> = { request: "Shop request", planned: "Planned", scan: "Scan to select" };

/** Transfers this godown still has to pick, scan and send. */
export function SendRow({ transfer }: { transfer: ReceivingTransfer }) {
  return (
    <Row href={"/admin/transfers/" + transfer.id} title={<Route transfer={transfer} />} right={transfer.pieces === null ? "Scan" : `${transfer.pieces} pcs`}>
      <span className="code">{transfer.ref}</span><Pill tone="plain">{KIND[transfer.kind]}</Pill><Pill tone="wait">Ready to send</Pill>
      {transfer.by && <span>{transfer.kind === "request" ? "Approved by" : "Started by"} {transfer.by}, {istDate(transfer.since)}</span>}
    </Row>
  );
}

/** Sent from here (or coming back here) and not yet fully scanned in. */
export function TransitRow({ transfer, now }: { transfer: ReceivingTransfer; now: number }) {
  const late = isLate(transfer.since, now);
  return (
    <Row href={"/admin/transfers/" + transfer.id} title={<Route transfer={transfer} />} right={`${transfer.pieces ?? 0} pcs`}>
      <span className="code">{transfer.ref}</span>
      {late ? <Pill tone="bad">On the road {daysOnRoad(transfer.since, now)} days</Pill> : <Pill tone="transit">In transit</Pill>}
      {transfer.received > 0 && <span>{transfer.received} of {transfer.pieces} scanned in</span>}
      {transfer.by && <span>Sent by {transfer.by}</span>}
    </Row>
  );
}
