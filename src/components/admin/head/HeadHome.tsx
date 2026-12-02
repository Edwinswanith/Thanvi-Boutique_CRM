"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { decisionWeight, HEAD_QUEUES, headSummary, isLate, oldestDecision, packColumns, plural, type HeadHomeData, type OwnerMoney } from "@/lib/headHome";
import { formatINR } from "@/lib/money";
import { api } from "@/lib/http";
import { DecisionCard, HEAD_CARDS } from "./HeadDecisions";
import { HeadNetwork } from "./HeadNetwork";
import { HeadOrdersPanel, HeadSalesPanel } from "./HeadSales";
import { OwnerMoneyPanels } from "./OwnerMoney";

const REFRESH_MS = 10_000;

function useLiveHome(initial: HeadHomeData, locationId?: string) {
  const [latest, setLatest] = useState<{ initial: HeadHomeData; data: HeadHomeData } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const query = locationId ? "?location=" + encodeURIComponent(locationId) : "";
    let pending = false;
    async function refresh() {
      if (pending || document.visibilityState === "hidden") return;
      pending = true;
      try {
        const data = await api<HeadHomeData>("/api/dashboard/head" + query, { signal: controller.signal });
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

const istTime = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" });

/**
 * Two columns with no holes on wide screens. On narrow screens the column
 * wrappers dissolve (display: contents) and `order` keeps the priority order.
 */
function Packed({ items }: { items: { key: string; weight: number; node: ReactNode }[] }) {
  if (items.length === 1) return <>{items[0].node}</>;
  const order = new Map(items.map((item, index) => [item.key, index]));
  return (
    <div className="flex flex-col gap-4 lg:grid lg:grid-cols-2 lg:items-start">
      {packColumns(items).map((column, index) => (
        <div key={index} className="contents lg:flex lg:flex-col lg:gap-4">
          {column.map((item) => <div key={item.key} style={{ order: order.get(item.key) }}>{item.node}</div>)}
        </div>
      ))}
    </div>
  );
}

interface Props {
  initial: HeadHomeData;
  roleName: string;
  /** Owner only: margin, forecast and vendor dues, read once per page load. */
  money?: OwnerMoney;
  /** Owner only: link to receive vendor stock. */
  receiveHref?: string;
}

export function HeadHome({ initial, roleName, money, receiveHref }: Props) {
  const home = useLiveHome(initial, initial.focus?.id);
  const owner = Boolean(money);
  const now = Date.parse(home.generatedAt);
  const summary = headSummary(home, now);
  const start = oldestDecision(home);
  const queues = HEAD_QUEUES.filter((queue) => home[queue]);
  const alerts = [
    ...home.onTheRoad.filter((alert) => isLate(alert.since, now)).map((alert) => ({
      ...alert, text: `${alert.from.name} → ${alert.to.name} has been on the road ${plural(Math.floor((now - Date.parse(alert.since)) / 86_400_000), "day")}.`,
    })),
    ...home.notSent.map((alert) => ({
      ...alert, text: `approved ${plural(Math.floor((now - Date.parse(alert.since)) / 86_400_000), "day")} ago, not sent yet: ${plural(alert.pieces, "piece")} for ${alert.to.name} are kept aside at ${alert.from.name}.`,
    })),
  ];
  const focusQuery = home.focus ? "&location=" + encodeURIComponent(home.focus.id) : "";
  const moneyLine = owner && home.sales
    ? ` ${formatINR(home.sales.today)} sold today${money?.dues ? ` · ${formatINR(money.dues.pending)} due to vendors${money.dues.overdue ? ` (${formatINR(money.dues.overdue)} overdue)` : ""}` : ""}.`
    : "";

  const header = (
    <header className="rise mb-4 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
      <div className="min-w-0">
        <h1 className="display text-4xl font-light">{owner ? "Business overview" : "Operations overview"}</h1>
        <p className="mt-1 text-ink-soft" data-testid="head-summary"><b className="text-ink">{summary.lead}</b> {summary.rest}{moneyLine}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2.5 text-xs text-ink-soft">
        <span>{roleName}</span>
        <span className="inline-flex items-center gap-2 rounded-full bg-ink px-3 py-1 font-semibold text-paper">
          {home.focus ? home.focus.name : "All locations"}
          {home.focus && <Link href="/admin" className="text-gold-bright" aria-label="Show all locations">✕ all</Link>}
        </span>
        <span className="flex items-center gap-1.5" aria-live="polite">
          <span key={home.generatedAt} className="gd-live size-2 rounded-full bg-leaf" aria-hidden="true" />Updated {istTime(home.generatedAt)}
        </span>
      </div>
    </header>
  );

  const network = home.locations.length > 0 && (
    <section aria-labelledby="hd-net-h" className={`panel p-4 ${owner ? "mb-6" : "mb-3"}`}>
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="hd-net-h" className="display text-lg">{home.focus ? "Focused on " + home.focus.name : "All locations"}</h2>
        <span className="text-xs text-ink-soft">Click a location to focus the page on it. Lines move only while stock is on the road.</span>
      </div>
      <HeadNetwork home={home} />
      {(alerts.length > 0 || home.webReceivingUnassigned) && (
        <ul className="mt-3 grid gap-2" aria-label="Transfers to follow up">
          {home.webReceivingUnassigned && (
            <li className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-gold-wash px-3 py-2 text-sm text-ink">
              <span>E-Commerce stock is waiting and nobody is assigned to receive it.</span>
              <Link href="/admin/settings/roles" className="font-semibold underline underline-offset-4">Roles &amp; permissions</Link>
            </li>
          )}
          {alerts.map((alert) => (
            <li key={alert.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-madder-wash px-3 py-2 text-sm text-madder">
              <b className="code">{alert.ref}</b><span>{alert.text}</span>
              <Link href={"/admin/transfers/" + alert.id} className="font-semibold underline underline-offset-4">Follow up</Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );

  const tools = (
    <div className="mb-6 grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
      <form action="/admin/inventory" method="get" className="flex overflow-hidden rounded-lg border border-line-strong bg-card focus-within:border-gold focus-within:shadow-[0_0_0_3px_var(--gold-wash)]">
        {home.focus && <input type="hidden" name="location" value={home.focus.id} />}
        <label htmlFor="hd-find" className="sr-only">Find item</label>
        <input id="hd-find" name="q" autoComplete="off" placeholder="Find item: scan or type a barcode, SKU or name" className="min-w-0 flex-1 bg-transparent px-4 py-3 text-base outline-none" />
        <button className="btn rounded-none border-l border-line-strong">Find</button>
      </form>
      {owner && receiveHref
        ? <Link href={receiveHref} className="btn btn-ghost bg-card py-3">Receive vendor stock</Link>
        : <Link href={"/admin/inventory/counts" + (focusQuery ? "?" + focusQuery.slice(1) : "")} className="btn btn-ghost bg-card py-3">Stock counts</Link>}
      <Link href="/admin/reports" className="btn btn-ghost bg-card py-3">Reports</Link>
    </div>
  );

  // Empty queues shrink to one "All clear" line; the rest pack into two columns without holes.
  const waiting = queues.filter((queue) => home[queue]!.total > 0);
  const clear = queues.filter((queue) => home[queue]!.total === 0);
  const cards = waiting.map((queue) => ({
    key: queue, weight: decisionWeight(home[queue]!.rows.length),
    node: <DecisionCard queue={queue} data={home[queue]!} startId={start?.decision.id ?? null} now={now} locationId={home.focus?.id} />,
  }));
  // Manager Head: sales and website orders fill whichever column the decisions leave short.
  const panels = owner ? [] : [
    ...(home.sales ? [{ key: "sales", weight: 2.6 + home.sales.byLocation.length * 0.3, node: <HeadSalesPanel sales={home.sales} focusName={home.focus?.name} /> }] : []),
    ...(home.orders ? [{ key: "orders", weight: 2, node: <HeadOrdersPanel orders={home.orders} /> }] : []),
  ];
  const allQuery = home.focus ? "location=" + encodeURIComponent(home.focus.id) : "";
  const decisions = (queues.length > 0 || panels.length > 0) && (
    <section aria-labelledby={queues.length ? "hd-decide" : undefined} aria-label={queues.length ? undefined : "Sales"} className="mb-6">
      {queues.length > 0 && (
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="hd-decide" className="display text-xl">Waiting for your decision</h2>
          <span className="text-sm text-ink-soft">Oldest first</span>
        </div>
      )}
      {clear.length > 0 && (
        <ul className="mb-5 flex flex-wrap items-center gap-2 text-sm" aria-label="Nothing waiting">
          <li><span className="rounded bg-leaf-wash px-2 py-0.5 text-xs font-semibold text-leaf">All clear</span></li>
          {clear.map((queue) => {
            const href = HEAD_CARDS[queue].all;
            return (
              <li key={queue}>
                <Link href={allQuery ? href + (href.includes("?") ? "&" : "?") + allQuery : href} data-testid={"hd-clear-" + queue}
                  className="inline-flex items-center gap-2 rounded-full border border-line bg-card px-3 py-1 hover:border-ink">
                  {HEAD_CARDS[queue].title} <b className="code">0</b>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {cards.length + panels.length > 0 && <Packed items={[...cards, ...panels]} />}
    </section>
  );

  // Owner: the sales bars and website orders stay as one row of equal height.
  const lower = owner && (home.sales || home.orders) && (
    <div className={`grid items-stretch gap-4 ${home.sales && home.orders ? "lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]" : ""}`}>
      {home.sales && <HeadSalesPanel sales={home.sales} focusName={home.focus?.name} barsOnly />}
      {home.orders && <HeadOrdersPanel orders={home.orders} />}
    </div>
  );

  return owner ? (
    <>{header}<OwnerMoneyPanels money={money!} sales={home.sales} />{tools}{decisions}{network}{lower}</>
  ) : (
    <>{header}{network}{tools}{decisions}</>
  );
}
