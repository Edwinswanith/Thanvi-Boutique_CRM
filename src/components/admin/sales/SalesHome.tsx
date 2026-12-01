"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Count } from "@/components/admin/godown/Count";
import { api } from "@/lib/http";
import { formatINR } from "@/lib/money";
import { hoursWaiting, isSold, salesSummary, todayTotals, type SalesBill, type SalesHomeData } from "@/lib/salesHome";

const REFRESH_MS = 10_000;
const MODE: Record<string, string> = { cash: "Cash", upi: "UPI", card: "Card", razorpay: "Razorpay" };
const istTime = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" });
const istDay = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" });
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function useLiveHome(initial: SalesHomeData, locationId?: string) {
  const [latest, setLatest] = useState<{ initial: SalesHomeData; data: SalesHomeData } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const query = locationId ? "?location=" + encodeURIComponent(locationId) : "";
    let pending = false;
    async function refresh() {
      if (pending || document.visibilityState === "hidden") return;
      pending = true;
      try {
        const data = await api<SalesHomeData>("/api/dashboard/sales" + query, { signal: controller.signal });
        if (!controller.signal.aborted) setLatest({ initial, data });
      } catch {
        // Keep the last snapshot until the next refresh.
      } finally {
        pending = false;
      }
    }
    const timer = window.setInterval(refresh, REFRESH_MS);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [initial, locationId]);
  return latest?.initial === initial ? latest.data : initial;
}

/** Bills that arrived after the first render, so their receipt line can print in. */
function useNewIds(bills: SalesBill[]) {
  const seen = useRef<Set<string> | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  useEffect(() => {
    const ids = bills.map((bill) => bill.id);
    if (!seen.current) { seen.current = new Set(ids); return; }
    const added = ids.filter((id) => !seen.current!.has(id));
    added.forEach((id) => seen.current!.add(id));
    if (added.length) setFresh(new Set(added));
  }, [bills]);
  return fresh;
}

interface Props {
  initial: SalesHomeData;
  locationId?: string;
  greeting: string;
  roleName: string;
  userName: string;
  links: { bill: string; invoices: string; find?: string };
}

export function SalesHome({ initial, locationId, greeting, roleName, userName, links }: Props) {
  const home = useLiveHome(initial, locationId);
  const now = Date.parse(home.generatedAt);
  const totals = todayTotals(home);
  const summary = salesSummary(home, formatINR);
  const fresh = useNewIds(home.today);
  const waitingTotal = home.today.filter((bill) => !isSold(bill)).reduce((total, bill) => total + bill.amount, 0);
  const where = home.location?.name ?? "Your shop";

  return (
    <>
      <header className="rise mb-5 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div className="min-w-0">
          <h1 className="display text-4xl font-light">{greeting}</h1>
          <p className="mt-1 text-ink-soft" data-testid="sales-summary"><b className="text-ink">{summary.lead}</b> {summary.rest}</p>
        </div>
        <p className="flex flex-wrap items-center gap-2.5 text-xs text-ink-soft">
          <span className="rounded-full bg-ink px-3 py-1 font-semibold text-paper">{where}</span><span>{roleName}</span>
        </p>
      </header>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(300px,1fr)]">
        <div className="min-w-0">
          <section aria-label="Counter" className="panel p-5 sm:p-6">
            <Link href={links.bill} aria-label="New bill" className="flex items-center gap-4 rounded-2xl bg-ink px-5 py-5 text-paper transition-colors hover:bg-ink-2 sm:px-6">
              <span className="grid size-14 flex-none place-items-center rounded-xl bg-gold-bright text-ink sm:size-16" aria-hidden="true">
                <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3" /></svg>
              </span>
              <span className="min-w-0"><b className="block text-2xl leading-tight">New bill</b><span className="block text-sm text-paper/75">Scan the sarees the customer is buying</span></span>
              <span className="ml-auto text-2xl text-gold-bright" aria-hidden="true">→</span>
            </Link>
            {links.find && (
              <form action={links.find} method="get" className="mt-4 flex overflow-hidden rounded-xl border border-line-strong bg-card focus-within:border-gold focus-within:shadow-[0_0_0_3px_var(--gold-wash)]">
                {locationId && <input type="hidden" name="location" value={locationId} />}
                <label htmlFor="sp-find" className="sr-only">Find item</label>
                <input id="sp-find" name="q" autoComplete="off" placeholder="Find item: scan or type a barcode, SKU or name" className="min-w-0 flex-1 bg-transparent px-4 py-3.5 text-base outline-none" />
                <button className="btn rounded-none border-l border-line-strong px-5">Find</button>
              </form>
            )}
            {links.find && <p className="mt-2 text-sm text-ink-soft">Customer asking for another colour or a piece from the back? Scan or search it here.</p>}
            <dl className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
              <div className="rounded-xl border border-line bg-card px-4 py-3"><dt className="text-sm text-ink-soft">My bills today</dt><dd className="code text-2xl font-semibold"><Count value={totals.bills} /></dd></div>
              <div className="rounded-xl border border-line bg-card px-4 py-3"><dt className="text-sm text-ink-soft">Pieces sold</dt><dd className="code text-2xl font-semibold"><Count value={totals.pieces} /></dd></div>
              <div className="col-span-2 rounded-xl border border-line bg-card px-4 py-3 sm:col-span-1"><dt className="text-sm text-ink-soft">My sales today</dt><dd className="code text-2xl font-semibold" data-testid="sales-today">{formatINR(totals.amount)}</dd></div>
            </dl>
            <div className="mt-4"><Link href={links.invoices} className="btn btn-ghost bg-card">My invoices</Link></div>
          </section>

          <section aria-labelledby="sp-waiting" className={`mt-5 overflow-hidden rounded-xl border bg-card ${home.waiting.length ? "border-gold-bright shadow-[0_0_0_3px_var(--gold-wash)]" : "border-line"}`}>
            <div className="flex items-center gap-3 px-5 pt-4 pb-3">
              <span className="grid size-10 flex-none place-items-center rounded-xl bg-gold-wash text-gold" aria-hidden="true">
                <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></svg>
              </span>
              <div className="min-w-0"><h2 id="sp-waiting" className="display text-lg leading-tight">Waiting for payment</h2>
                <p className="text-xs text-ink-soft">Payment links sent. The sarees stay held until the customer pays.</p></div>
              <span className="code ml-auto text-2xl font-semibold">{home.waiting.length}</span>
            </div>
            {home.waiting.length ? (
              <ul className="divide-y divide-line border-t border-line">
                {home.waiting.map((bill) => {
                  const hours = hoursWaiting(bill, now);
                  return (
                    <li key={bill.id}>
                      <Link href={links.invoices + "/" + bill.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 px-5 py-3 text-sm hover:bg-gold-wash/35">
                        <b className="font-semibold">{bill.customer}</b><span className="code font-semibold">{formatINR(bill.amount)}</span>
                        <span className="col-span-2 flex flex-wrap items-center gap-2 text-xs text-ink-soft">
                          <span className="code">{bill.number}</span>
                          <span className="rounded bg-gold-wash px-2 py-0.5 font-semibold text-ink">Payment link sent {istTime(bill.at)}</span>
                          {hours >= 1 && <span className={`rounded px-2 py-0.5 font-semibold ${hours >= 24 ? "bg-madder-wash text-madder" : "bg-ink/5 text-ink-soft"}`}>{hours >= 24 ? `${Math.floor(hours / 24)} d` : `${hours} h`} waiting</span>}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            ) : <p className="border-t border-line px-5 py-4 text-sm text-ink-soft"><span className="rounded bg-leaf-wash px-2 py-0.5 text-xs font-semibold text-leaf">All clear</span> No payments pending.</p>}
          </section>
        </div>

        <section aria-labelledby="sp-receipt" className="sp-roll">
          <div className="sp-slot" aria-hidden="true" />
          <div className="sp-receipt">
            <h2 id="sp-receipt" className="text-center text-[15px] font-bold tracking-[0.06em]">MY BILLS TODAY</h2>
            <p className="code mt-0.5 mb-2.5 text-center text-xs text-ink-soft">{where} · {userName} · {istDay(home.generatedAt)}</p>
            <div className="sp-rule" />
            {home.today.length ? (
              <ul aria-label="Bills today">
                {home.today.map((bill) => (
                  <li key={bill.id} className={fresh.has(bill.id) ? "sp-print" : ""}>
                    <Link href={links.invoices + "/" + bill.id} className="code grid grid-cols-[auto_minmax(0,1fr)_auto] gap-x-2.5 py-1.5 text-[13px] hover:bg-ivory">
                      <span>{istTime(bill.at)}</span><span className="truncate">{bill.number}</span>
                      <span className="text-right font-semibold whitespace-nowrap">{formatINR(bill.amount)}</span>
                      <span className="col-span-2 col-start-2 text-[11.5px] text-ink-soft">
                        {bill.customer} · {plural(bill.pieces, "pc")}{bill.mode ? " · " + (MODE[bill.mode] ?? bill.mode) : ""} · <b className={isSold(bill) ? "" : "text-gold"}>{isSold(bill) ? "PAID" : "WAITING"}</b>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : <p className="py-3 text-center text-sm text-ink-soft">No bills yet today</p>}
            <div className="sp-rule" />
            <p className="code flex justify-between text-[15px] font-bold"><span>SOLD TODAY</span><span>{formatINR(totals.amount)}</span></p>
            <p className="code mt-0.5 flex justify-between text-xs text-ink-soft">
              <span>{plural(totals.sold, "bill")} · {plural(totals.pieces, "piece")}</span><span>{waitingTotal ? formatINR(waitingTotal) + " waiting" : "nothing waiting"}</span>
            </p>
            <p className="mt-3 text-center text-xs text-ink-soft">Only your own bills · closed and paid bills count as sales</p>
            <Link href={links.invoices} className="mt-3 block text-center text-sm font-semibold underline underline-offset-4">Open all my invoices</Link>
          </div>
        </section>
      </div>
    </>
  );
}
