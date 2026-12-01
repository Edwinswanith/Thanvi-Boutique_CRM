import Link from "next/link";
import { pctChange, type HeadHomeData, type HeadSales as Sales } from "@/lib/headHome";
import { formatINR } from "@/lib/money";

function Change({ current, previous, against }: { current: number; previous: number; against: string }) {
  const pct = pctChange(current, previous);
  if (pct === null) return <span className="text-xs text-ink-soft">No sales {against} to compare</span>;
  return (
    <span className="text-xs text-ink-soft">
      <b className={pct >= 0 ? "text-leaf" : "text-madder"}>{pct >= 0 ? "↑" : "↓"} {Math.abs(pct)}%</b> vs {against}
    </span>
  );
}

export function HeadSalesPanel({ sales, focusName, barsOnly = false }: { sales: Sales; focusName?: string; barsOnly?: boolean }) {
  const max = Math.max(1, ...sales.byLocation.map((row) => row.amount));
  return (
    <section aria-labelledby="hd-sales" className="panel p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="hd-sales" className="display text-xl">{barsOnly ? "Sales by location" : "Sales"}{focusName ? " · " + focusName : ""}</h2>
        <span className="text-xs text-ink-soft">{barsOnly ? "Last 7 days" : "Sales only · no cost or margin"}{sales.includesSample ? " · includes sample sales" : ""}</span>
      </div>
      {!barsOnly && <dl className="mt-3 mb-4 grid grid-cols-2 gap-3">
        <div><dt className="text-sm text-ink-soft">Today</dt><dd className="code text-2xl font-semibold">{formatINR(sales.today)}</dd><Change current={sales.today} previous={sales.yesterday} against="yesterday" /></div>
        <div><dt className="text-sm text-ink-soft">Last 7 days</dt><dd className="code text-2xl font-semibold">{formatINR(sales.week)}</dd><Change current={sales.week} previous={sales.previousWeek} against="the 7 days before" /></div>
      </dl>}
      {sales.byLocation.length > 0 && (
        <>
          {!barsOnly && <p className="mb-1.5 text-xs text-ink-soft">Last 7 days by location</p>}
          <ul className="grid gap-1.5" aria-label="Sales in the last 7 days by location">
            {sales.byLocation.map((row) => (
              <li key={row.id}>
                <Link href={"/admin?location=" + row.id} className="grid grid-cols-[6rem_minmax(0,1fr)_auto] items-center gap-2.5 text-sm hover:underline">
                  <span className="truncate">{row.name}</span>
                  <span className="h-3 overflow-hidden rounded-full bg-ink/5">
                    <span className={`block h-full rounded-full ${row.type === "online" ? "bg-gold" : "bg-maroon"}`} style={{ width: `${(row.amount / max) * 100}%` }} />
                  </span>
                  <span className="code whitespace-nowrap font-semibold">{formatINR(row.amount)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

export function HeadOrdersPanel({ orders }: { orders: NonNullable<HeadHomeData["orders"]> }) {
  const states = [["Confirmed", orders.confirmed, false], ["Payment pending", orders.pending, orders.pending > 0], ["Paid", orders.paid, false]] as const;
  return (
    <section aria-labelledby="hd-orders" className="panel p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="hd-orders" className="display text-xl">Website orders</h2>
        <Link href="/admin/orders" className="text-sm font-semibold underline underline-offset-4">Online orders</Link>
      </div>
      <dl className="my-3 grid grid-cols-3 gap-2.5">
        {states.map(([label, value, waiting]) => (
          <div key={label} className={`flex flex-col-reverse rounded-lg border px-3 py-2.5 ${waiting ? "border-gold-bright bg-gold-wash/40" : "border-line"}`}>
            <dt className="text-xs text-ink-soft">{label}</dt><dd className="code text-xl font-semibold">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-ink-soft">Test checkout orders. Packing and shipping steps are not recorded yet.</p>
    </section>
  );
}
