import Link from "next/link";
import { pctChange, type HeadSales, type OwnerMoney } from "@/lib/headHome";
import { formatINR } from "@/lib/money";

function Change({ current, previous, against }: { current: number; previous: number; against: string }) {
  const pct = pctChange(current, previous);
  if (pct === null) return <span className="text-xs text-ink-soft">No sales {against} to compare</span>;
  return <span className="text-xs text-ink-soft"><b className={pct >= 0 ? "text-leaf" : "text-madder"}>{pct >= 0 ? "↑" : "↓"} {Math.abs(pct)}%</b> vs {against}</span>;
}

const lock = <span className="rounded bg-maroon-wash px-1.5 py-0.5 text-[11px] font-bold text-maroon">Owner only</span>;
const lakh = (paise: number) => "₹" + (paise / 10_000_000).toFixed(1) + " lakh";

/** Owner-only money: sales with margin, the forecast range and vendor dues. */
export function OwnerMoneyPanels({ money, sales }: { money: OwnerMoney; sales: HeadSales | null }) {
  const { forecast, dues, margin } = money;
  const span = Math.max(1, forecast.high * 1.15);
  return (
    <div className="mb-6 grid gap-4 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)_minmax(0,1.1fr)]">
      {sales && (
        <section aria-labelledby="ow-sales" className="panel flex flex-col gap-1.5 p-4">
          <h2 id="ow-sales" className="flex items-center justify-between gap-2 text-sm font-semibold text-ink-soft">Sales today {margin && lock}</h2>
          <p className="code text-3xl font-semibold">{formatINR(sales.today)}</p>
          <Change current={sales.today} previous={sales.yesterday} against="yesterday" />
          <p className="mt-1 flex justify-between gap-3 border-t border-line pt-2 text-sm"><span>Last 7 days</span>
            <span className="text-right"><b className="code">{formatINR(sales.week)}</b><br /><Change current={sales.week} previous={sales.previousWeek} against="the 7 days before" /></span></p>
          {margin && (
            <p className="flex justify-between gap-3 border-t border-line pt-2 text-sm"><span>Gross margin, last 30 days</span>
              <span className="text-right"><b className="code">{margin.pct}%</b><br /><span className="text-xs text-ink-soft">cost known for {margin.coveredPct}% of sales</span></span></p>
          )}
          <Link href="/admin/reports" className="mt-auto pt-1 text-sm font-semibold underline underline-offset-4">Open sales report</Link>
        </section>
      )}
      <section aria-labelledby="ow-forecast" className="panel flex flex-col gap-1.5 p-4">
        <h2 id="ow-forecast" className="text-sm font-semibold text-ink-soft">Next 7 days, expected</h2>
        <p className="code text-3xl font-semibold">{lakh(forecast.total)}</p>
        <p className="text-xs text-ink-soft">Likely between {lakh(forecast.low)} and {lakh(forecast.high)}</p>
        <div className="relative my-1.5 h-2.5 rounded-full bg-ink/5" role="img" aria-label={`Forecast ${lakh(forecast.total)}, range ${lakh(forecast.low)} to ${lakh(forecast.high)}`}>
          <span className="forecast-fill absolute inset-y-0 rounded-full" style={{ left: `${(forecast.low / span) * 100}%`, width: `${((forecast.high - forecast.low) / span) * 100}%` }} />
          <span className="absolute -top-1 h-4 w-0.5 rounded bg-ink" style={{ left: `${(forecast.total / span) * 100}%` }} />
        </div>
        <p className="text-xs text-ink-soft">
          {forecast.basisDays >= 14 ? "Built from recent weeks of the same weekdays, nudged by the recent trend." : "Little sales history yet, so this is a plain daily average."}
          {" "}Confidence: {forecast.confidence}. A guide, not a promise.
        </p>
        <Link href="/admin/reports" className="mt-auto pt-1 text-sm font-semibold underline underline-offset-4">See how it is worked out</Link>
      </section>
      {dues && (
        <section aria-labelledby="ow-dues" className="panel flex flex-col gap-1.5 p-4">
          <h2 id="ow-dues" className="flex items-center justify-between gap-2 text-sm font-semibold text-ink-soft">Due to vendors {lock}</h2>
          <p className="code text-3xl font-semibold" data-testid="vendor-pending">{formatINR(dues.pending)}</p>
          {dues.overdue > 0
            ? <p className="text-xs font-semibold text-madder">{formatINR(dues.overdue)} overdue · {dues.overdueBills} {dues.overdueBills === 1 ? "bill" : "bills"}</p>
            : <p className="text-xs text-ink-soft">Nothing overdue</p>}
          {dues.top.map((vendor) => (
            <p key={vendor.name} className="flex justify-between gap-3 text-sm"><span className="min-w-0 truncate">{vendor.name}</span><b className="code">{formatINR(vendor.pending)}</b></p>
          ))}
          <p className="flex justify-between gap-3 border-t border-line pt-2 text-sm"><span>Paid in the last 30 days</span><b className="code">{formatINR(dues.paidLast30)}</b></p>
          {dues.includesSample && <p className="text-xs text-ink-soft">Includes sample bills.</p>}
          <Link href="/admin/payables" className="mt-auto pt-1 text-sm font-semibold underline underline-offset-4">Vendor dues</Link>
        </section>
      )}
    </div>
  );
}
