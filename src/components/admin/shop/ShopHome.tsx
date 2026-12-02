"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { AllClear, Packed } from "@/components/admin/Packed";
import { Empty, istTime, Pill, Row, WorkCard } from "@/components/admin/receiving/ReceivingCards";
import { api } from "@/lib/http";
import { formatINR } from "@/lib/money";
import { currentStep, plural, REQUEST_STEPS, salesChange, shopStart, shopSummary, STEP_NOTE, type ShopHomeData, type ShopTransfer } from "@/lib/shopHome";
import { ShopScene } from "./ShopScene";

const REFRESH_MS = 10_000;

function useLiveHome(initial: ShopHomeData, locationId?: string) {
  const [latest, setLatest] = useState<{ initial: ShopHomeData; data: ShopHomeData } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const query = locationId ? "?location=" + encodeURIComponent(locationId) : "";
    let pending = false;
    async function refresh() {
      if (pending || document.visibilityState === "hidden") return;
      pending = true;
      try {
        const data = await api<ShopHomeData>("/api/dashboard/shop" + query, { signal: controller.signal });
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

const ICONS = {
  receive: <path d="M12 3v10M8 9l4 4 4-4M4 13v6h16v-6" />,
  shop: <path d="M4 9h16l-1.5-4h-13zM5 9v11h14V9M10 20v-5h4v5" />,
  bill: <path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6" />,
  count: <path d="M9 4h6v3H9zM6 6h3M15 6h3v15H6V6M9 13l2 2 4-4" />,
};

/** IST date and time; "today" when it is today, so the row stays short. */
function when(iso: string, now: number) {
  const day = (ms: number) => new Date(ms).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" });
  const ms = Date.parse(iso);
  if (day(ms) === day(now)) return "today " + istTime(iso);
  if (day(ms) === day(now - 86_400_000)) return "yesterday " + istTime(iso);
  return new Date(ms).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

function Steps({ status }: { status: ShopTransfer["status"] }) {
  const at = currentStep(status);
  return (
    <ol className="sm-steps" aria-label={`Step ${at} of ${REQUEST_STEPS.length - 1}: ${REQUEST_STEPS[at]}`}>
      {REQUEST_STEPS.map((step, index) => (
        <li key={step} className={index < at ? "sm-done" : index === at ? "sm-now" : ""}><i aria-hidden="true" />{step}</li>
      ))}
    </ol>
  );
}

export interface ShopLinks {
  request?: string;
  incoming: string;
  requests: string;
  inventory: string;
  bill?: string;
  invoices?: string;
  counts?: string;
  location?: string;
}

interface Props {
  initial: ShopHomeData;
  locationId?: string;
  links: ShopLinks;
  greeting: string;
  roleName: string;
}

export function ShopHome({ initial, locationId, links, greeting, roleName }: Props) {
  const home = useLiveHome(initial, locationId);
  const now = Date.parse(home.generatedAt);
  const start = shopStart(home);
  const summary = shopSummary(home, formatINR);
  const name = home.location?.name ?? "Your shop";
  const counter = home.counter;
  const change = counter ? salesChange(counter) : null;

  return (
    <>
      <header className="rise mb-4 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div className="min-w-0">
          <h1 className="display text-4xl font-light">{greeting}</h1>
          <p className="mt-1 text-ink-soft" data-testid="shop-summary"><b className="text-ink">{summary.lead}</b> {summary.rest}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 text-xs text-ink-soft">
          <span className="rounded-full bg-ink px-3 py-1 font-semibold text-paper">{name}</span>
          <span>{roleName}</span>
          <span className="flex items-center gap-1.5" aria-live="polite">
            <span key={home.generatedAt} className="gd-live size-2 rounded-full bg-leaf" aria-hidden="true" />Updated {istTime(home.generatedAt)}
          </span>
        </div>
      </header>

      <ShopScene home={home} start={start} links={links} />
      <p className="gd-sum">
        {home.available !== null && <span>{home.available} pieces in shop</span>}
        <span>{home.arriving ? `${home.arriving} arriving` : "Nothing arriving"}</span>
        {counter && <span>{formatINR(counter.today)} today</span>}
      </p>

      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-[auto_minmax(0,1fr)_auto_auto]">
        {links.request && <Link href={links.request} className="btn btn-primary px-6 py-3 text-base sm:col-span-2 lg:col-span-1">Request stock</Link>}
        <form action="/admin/inventory" method="get" className="flex overflow-hidden rounded-lg border border-line-strong bg-card focus-within:border-gold focus-within:shadow-[0_0_0_3px_var(--gold-wash)] sm:col-span-2 lg:col-span-1">
          {links.location && <input type="hidden" name="location" value={links.location} />}
          <label htmlFor="sm-find" className="sr-only">Find item</label>
          <input id="sm-find" name="q" autoComplete="off" placeholder="Find item: scan or type a barcode, SKU or name" className="min-w-0 flex-1 bg-transparent px-4 py-3 text-base outline-none" />
          <button className="btn rounded-none border-l border-line-strong">Find</button>
        </form>
        {links.bill && <Link href={links.bill} className="btn btn-ghost bg-card py-3">New bill</Link>}
        {links.counts && <Link href={links.counts} className="btn btn-ghost bg-card py-3">Count stock</Link>}
      </div>

      <AllClear label="Nothing waiting" items={[
        ...(home.incoming?.total === 0 ? [{ key: "receive", title: "Receive stock", href: links.incoming }] : []),
        ...(home.requests?.total === 0 ? [{ key: "requests", title: "My stock requests", href: links.requests }] : []),
        ...(home.counts?.total === 0 ? [{ key: "counts", title: "Stock counts to approve", href: links.counts ?? "/admin/inventory/counts" }] : []),
      ]} />
      <Packed items={[
        ...(home.incoming?.total ? [{ key: "receive", weight: 1.5 + Math.min(3, home.incoming.rows.length), node: (
          <WorkCard id="sm-receive" title="Receive stock" what="Stock sent to this shop. Open it and scan each piece in." count={home.incoming.total}
            icon={ICONS.receive} tint="bg-ink/5 text-ink" start={start === "receive"} footer={{ href: links.incoming, label: "Incoming transfers", primary: start === "receive" }}>
            {home.incoming.rows.length ? (
              <ul className="divide-y divide-line border-t border-line">
                {home.incoming.rows.map((row) => (
                  <Row key={row.id} href={"/admin/transfers/" + row.id} title={`${row.from.name} → ${name}`} right={`${row.pieces} pcs`}>
                    <span className="code">{row.ref}</span>
                    {row.received ? <Pill tone="wait">{row.received} of {row.pieces} scanned</Pill> : <Pill tone="transit">In transit</Pill>}
                    <span>Sent {when(row.since, now)}</span>
                  </Row>
                ))}
              </ul>
            ) : <Empty>Nothing on the way.</Empty>}
          </WorkCard>
        ) }] : []),
        ...(home.requests?.total ? [{ key: "requests", weight: 1.5 + 1.4 * home.requests.rows.length, node: (
          <WorkCard id="sm-requests" title="My stock requests" what="What this shop asked for and where each request stands." count={home.requests.total}
            icon={ICONS.shop} tint="bg-maroon-wash text-maroon" start={false} footer={{ href: links.requests, label: "All open transfers" }}>
            {home.requests.rows.length ? (
              <ul className="divide-y divide-line border-t border-line" aria-label="Stock requests in progress">
                {home.requests.rows.map((row) => (
                  <li key={row.id}>
                    <Link href={"/admin/transfers/" + row.id} className="block px-4 py-3 text-sm transition-colors hover:bg-gold-wash/35">
                      <span className="flex flex-wrap items-baseline justify-between gap-2">
                        <b className="font-semibold">{plural(row.pieces, "piece")} · {plural(row.products, "product")}</b>
                        <span className="code text-xs text-ink-soft">{row.ref}</span>
                      </span>
                      <span className="mt-0.5 block text-xs text-ink-soft">{STEP_NOTE[row.status]} · from {row.from.name} · {when(row.since, now)}</span>
                      <Steps status={row.status} />
                    </Link>
                  </li>
                ))}
              </ul>
            ) : <p className="border-t border-line px-4 py-4 text-sm text-ink-soft">No requests in progress.{links.request ? " Use Request stock to ask the godown for more." : ""}</p>}
          </WorkCard>
        ) }] : []),
        ...(counter ? [{ key: "counter", weight: 3 + 0.45 * Math.max(1, counter.staff.length) + 0.9 * counter.waiting.rows.length, node: (
          <WorkCard id="sm-counter" title="Today at the counter" what="This shop's sales today. Sales only, no cost or margin." count={counter.bills}
            icon={ICONS.bill} tint="bg-gold-wash text-gold" start={false} footer={{ href: links.invoices ?? "/admin/billing/invoices", label: "Shop invoices" }}>
            <dl className="grid grid-cols-2 gap-2.5 px-4 pb-3">
              <div className="rounded-lg border border-line px-3 py-2.5">
                <dt className="text-xs text-ink-soft">Sold today</dt>
                <dd className="code text-xl font-semibold">{formatINR(counter.today)}</dd>
                <dd className="text-xs text-ink-soft">{change === null ? "No sales yesterday to compare" : <><b className={change >= 0 ? "text-leaf" : "text-madder"}>{change >= 0 ? "↑" : "↓"} {Math.abs(change)}%</b> vs yesterday</>}</dd>
              </div>
              <div className="rounded-lg border border-line px-3 py-2.5">
                <dt className="text-xs text-ink-soft">Bills today</dt>
                <dd className="code text-xl font-semibold">{counter.bills}</dd>
                <dd>{counter.waiting.total ? <Pill tone="wait">{counter.waiting.total} waiting for payment</Pill> : <span className="text-xs text-ink-soft">None waiting for payment</span>}</dd>
              </div>
            </dl>
            {counter.staff.length ? (
              <ul className="divide-y divide-line border-t border-line text-sm" aria-label="Sales today by salesperson">
                {counter.staff.map((person) => (
                  <li key={person.name} className="grid grid-cols-[minmax(0,1fr)_auto_auto] gap-3 px-4 py-2">
                    <span className="truncate">{person.name}</span>
                    <span className="code text-ink-soft">{plural(person.bills, "bill")}</span>
                    <b className="code">{formatINR(person.amount)}</b>
                  </li>
                ))}
              </ul>
            ) : <p className="border-t border-line px-4 py-3 text-sm text-ink-soft">No sales yet today.</p>}
            {counter.waiting.rows.length > 0 && (
              <ul className="divide-y divide-line border-t border-line" aria-label="Bills waiting for payment">
                {counter.waiting.rows.map((bill) => (
                  <Row key={bill.id} href={"/admin/billing/invoices/" + bill.id} title={bill.customer} right={formatINR(bill.amount)}>
                    <span className="code">{bill.number}</span><Pill tone="wait">Waiting for payment</Pill><span>{when(bill.at, now)}</span>
                  </Row>
                ))}
              </ul>
            )}
            {counter.includesSample && <p className="px-4 pt-2 text-xs text-ink-soft">Includes sample sales.</p>}
          </WorkCard>
        ) }] : []),
        ...(home.counts?.total ? [{ key: "counts", weight: 1.5 + Math.min(3, home.counts.rows.length), node: (
          <WorkCard id="sm-counts" title="Stock counts to approve" what="Counts at this shop that did not match the system." count={home.counts.total}
            icon={ICONS.count} tint="bg-ink/5 text-ink" start={start === "counts"} startLabel="Check first"
            footer={{ href: links.counts ?? "/admin/inventory/counts", label: "Stock counts" }}>
            {home.counts.rows.length ? (
              <ul className="divide-y divide-line border-t border-line">
                {home.counts.rows.map((count) => (
                  <Row key={count.id} href={"/admin/inventory/counts/" + count.id} title={plural(count.differences, "difference")} right="Review">
                    <span className="code">{count.ref}</span>{count.detail && <span>{count.detail}</span>}<span>{when(count.since, now)}</span>
                  </Row>
                ))}
              </ul>
            ) : <Empty>No counts waiting.</Empty>}
          </WorkCard>
        ) }] : []),
      ]} />
    </>
  );
}
