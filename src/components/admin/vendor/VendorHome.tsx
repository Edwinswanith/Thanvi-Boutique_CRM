import Link from "next/link";
import { PageHeader } from "@/components/admin/PageHeader";
import { PAYMENT_MODE_LABELS } from "@/lib/payables";
import { formatINR } from "@/lib/money";
import type { Actor } from "@/server/actor";
import { getVendorDashboard, type DeliveryBillStage, type VendorDashboard } from "@/server/services/vendorPortal";
import { VendorUnassigned, vendorAmount, vendorDate } from "./VendorWorkspace";

const DAY_MS = 86_400_000;
const SOON_DAYS = 7;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

type Bill = VendorDashboard["openBills"][number];

function daysUntil(iso: string, now: number) {
  return Math.ceil((Date.parse(iso) - now) / DAY_MS);
}

function DueChip({ bill, now }: { bill: Bill; now: number }) {
  if (bill.status === "draft") return <span className="rounded bg-ink/5 px-2 py-0.5 text-xs font-semibold text-ink-soft">Bill being prepared by Thanvi</span>;
  const days = daysUntil(bill.dueDate, now);
  if (days < 0) return <span className="rounded bg-madder-wash px-2 py-0.5 text-xs font-semibold text-madder">Overdue {plural(-days, "day")}</span>;
  if (days <= SOON_DAYS) return <span className="rounded bg-gold-wash px-2 py-0.5 text-xs font-semibold text-ink">Due in {plural(days, "day")}</span>;
  return <span className="rounded bg-ink/5 px-2 py-0.5 text-xs font-semibold text-ink-soft">Due {vendorDate(bill.dueDate)}</span>;
}

/** Everything billed, split by where the money stands. */
function Statement({ data, now }: { data: VendorDashboard; now: number }) {
  const recorded = data.openBills.filter((bill) => bill.status !== "draft" && (bill.outstanding ?? 0) > 0);
  const bucket = (test: (days: number) => boolean) => recorded.filter((bill) => test(daysUntil(bill.dueDate, now))).reduce((total, bill) => total + (bill.outstanding ?? 0), 0);
  const overdue = bucket((days) => days < 0);
  const soon = bucket((days) => days >= 0 && days <= SOON_DAYS);
  const later = data.invoices.outstanding - overdue - soon;
  const billed = data.invoices.billed;
  const next = recorded.filter((bill) => daysUntil(bill.dueDate, now) >= 0)[0];
  const parts = [
    { label: "Paid", value: data.invoices.paid, colour: "bg-leaf" },
    { label: "Due later", value: later, colour: "bg-line-strong" },
    { label: `Due within ${SOON_DAYS} days`, value: soon, colour: "bg-gold-bright" },
    { label: "Overdue", value: overdue, colour: "bg-madder" },
  ];
  return (
    <section aria-label="Your account with Thanvi Boutique" className="panel mb-6 grid gap-x-8 gap-y-5 p-5 sm:p-6 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
      <div>
        <p className="text-sm text-ink-soft">Thanvi Boutique owes you</p>
        <p className="code text-4xl font-semibold leading-tight sm:text-5xl" data-testid="vendor-owed">{formatINR(data.invoices.outstanding)}</p>
        <p className="mt-1 text-sm text-ink-soft">
          {data.invoices.outstanding > 0 ? `of ${formatINR(billed)} billed so far · ${formatINR(data.invoices.paid)} paid` : `Everything billed so far is paid · ${formatINR(data.invoices.paid)} in total`}
        </p>
      </div>
      <div className="grid content-start gap-2.5 text-sm">
        {overdue > 0 && (
          <p className="rounded-xl border border-madder/30 bg-madder-wash px-4 py-2.5"><span className="block text-xs text-ink-soft">Overdue</span>
            <b className="code text-madder">{formatINR(overdue)}</b> · {plural(data.invoices.overdue, "bill")} past the due date</p>
        )}
        {next && (
          <p className="rounded-xl border border-gold-bright/60 bg-gold-wash/40 px-4 py-2.5"><span className="block text-xs text-ink-soft">Next payment due</span>
            <b className="code">{formatINR(next.outstanding ?? 0)}</b> on {vendorDate(next.dueDate)} (in {plural(daysUntil(next.dueDate, now), "day")})</p>
        )}
        {data.invoices.drafts > 0 && (
          <p className="rounded-xl border border-line px-4 py-2.5" data-testid="vendor-drafts">{plural(data.invoices.drafts, "bill")} being prepared by Thanvi. The amount appears once it is entered.</p>
        )}
        <p className="rounded-xl border border-line px-4 py-2.5"><span className="block text-xs text-ink-soft">Last payment received</span>
          {data.lastPayment
            ? <><b className="code">{formatINR(data.lastPayment.amount)}</b> · {PAYMENT_MODE_LABELS[data.lastPayment.mode]} · {vendorDate(data.lastPayment.paidAt)} {data.lastPayment.reference && <span className="code text-xs text-ink-soft">{data.lastPayment.reference}</span>}</>
            : "No payments yet"}
        </p>
      </div>
      {billed > 0 && (
        <div className="lg:col-span-2">
          <div className="flex h-5 overflow-hidden rounded-full bg-ink/5" role="img" aria-label={parts.map((part) => `${part.label} ${formatINR(part.value)}`).join(", ")}>
            {parts.filter((part) => part.value > 0).map((part) => <span key={part.label} className={part.colour} style={{ width: `${(part.value / billed) * 100}%` }} />)}
          </div>
          <p className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1 text-sm text-ink-soft">
            {parts.map((part) => (
              <span key={part.label} className="inline-flex items-center gap-1.5"><span className={`size-3 rounded-sm ${part.colour}`} aria-hidden="true" />{part.label} <b className="code text-ink">{formatINR(part.value)}</b></span>
            ))}
          </p>
        </div>
      )}
    </section>
  );
}

const STAGE: Record<DeliveryBillStage, { billed: "done" | "wait"; paid: "done" | "part" | "none"; billedText: string; paidText: string }> = {
  none: { billed: "wait", paid: "none", billedText: "being prepared", paidText: "not yet" },
  draft: { billed: "wait", paid: "none", billedText: "being prepared", paidText: "not yet" },
  unpaid: { billed: "done", paid: "none", billedText: "bill recorded", paidText: "not yet" },
  partial: { billed: "done", paid: "part", billedText: "bill recorded", paidText: "part paid" },
  paid: { billed: "done", paid: "done", billedText: "bill recorded", paidText: "fully paid" },
};

function Step({ state, title, text }: { state: "done" | "part" | "wait" | "none"; title: string; text: string }) {
  const dot = { done: "border-leaf bg-leaf", part: "border-leaf bg-[linear-gradient(90deg,var(--leaf)_50%,#fff_50%)]", wait: "border-gold-bright bg-gold-wash", none: "border-line-strong bg-card" }[state];
  return (
    <li className={`relative pt-6 text-xs ${state === "done" ? "text-ink" : "text-ink-soft"}`}>
      <span className={`absolute top-0 left-0 size-4 rounded-full border-2 ${dot}`} aria-hidden="true" />
      <b className="block font-semibold">{title}</b>{text}
    </li>
  );
}

export async function VendorHome({ actor }: { actor: Actor }) {
  const data = await getVendorDashboard(actor);
  if (!data) return <VendorUnassigned title="Vendor dashboard" />;
  return <VendorHomeView data={data} />;
}

/** The supplier's statement: owed, due by date, and each delivery's journey to payment. */
export function VendorHomeView({ data }: { data: VendorDashboard }) {
  const now = Date.parse(data.generatedAt);
  const { deliveries, invoices } = data;
  return (
    <>
      <PageHeader title="Vendor dashboard" description={data.supplierName} actions={(
        <nav aria-label="Supplier shortcuts" className="flex flex-wrap gap-2">
          <Link href="/admin/vendor/deliveries" className="btn btn-primary">View deliveries</Link>
          <Link href="/admin/vendor/payments" className="btn btn-ghost">View payments</Link>
        </nav>
      )} />
      <Statement data={data} now={now} />
      {invoices.samples > 0 && <p className="-mt-3 mb-5 text-xs text-ink-soft">Totals include sample invoices.</p>}

      <div className="grid items-start gap-5 lg:grid-cols-2">
        <section aria-labelledby="vendor-due" className="panel overflow-hidden">
          <div className="flex flex-wrap items-baseline justify-between gap-2 px-5 pt-4 pb-2">
            <h2 id="vendor-due" className="display text-xl">Payments due</h2>
            <Link href="/admin/vendor/payments" className="text-sm font-semibold underline underline-offset-4">All invoices</Link>
            <p className="w-full text-xs text-ink-soft">Oldest due date first. Due dates are set by Thanvi, normally 30 days after delivery.</p>
          </div>
          {data.openBills.length ? (
            <ul className="divide-y divide-line border-t border-line">
              {data.openBills.map((bill) => (
                <li key={bill.id}>
                  <Link href={"/admin/vendor/payments/" + bill.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 px-5 py-3 text-sm hover:bg-gold-wash/35">
                    <b className="code font-semibold">{bill.reference}</b>
                    <span className="code text-right font-semibold">{bill.outstanding === null ? "—" : formatINR(bill.outstanding)}</span>
                    <span className="col-span-2 flex flex-wrap items-center gap-2 text-xs text-ink-soft">
                      <DueChip bill={bill} now={now} />
                      {bill.status === "partial" && <span className="rounded bg-leaf-wash px-2 py-0.5 font-semibold text-leaf">{vendorAmount(bill.paid)} paid</span>}
                      {bill.receiptRef && <span>Delivery <span className="code">{bill.receiptRef}</span></span>}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : <p className="border-t border-line px-5 py-4 text-sm text-ink-soft"><span className="rounded bg-leaf-wash px-2 py-0.5 text-xs font-semibold text-leaf">All paid</span> Nothing is due. New bills appear here after your next delivery.</p>}
        </section>

        <section aria-labelledby="vendor-recent-deliveries" className="panel overflow-hidden">
          <div className="flex flex-wrap items-baseline justify-between gap-2 px-5 pt-4 pb-2">
            <h2 id="vendor-recent-deliveries" className="display text-xl">Your recent deliveries</h2>
            <Link href="/admin/vendor/deliveries" className="text-sm font-semibold underline underline-offset-4">All deliveries</Link>
            <p className="w-full text-xs text-ink-soft">
              <span data-testid="vendor-deliveries">{deliveries.totals.deliveries} {deliveries.totals.deliveries === 1 ? "delivery" : "deliveries"}</span> · <span data-testid="vendor-pieces">{plural(deliveries.totals.pieces, "piece")}</span> received in total
            </p>
          </div>
          {deliveries.rows.length ? (
            <ul className="divide-y divide-line border-t border-line">
              {deliveries.rows.map((row) => {
                const stage = STAGE[row.bill];
                return (
                  <li key={row.receiptRef + row.sku} className="px-5 py-3 text-sm">
                    <p className="flex flex-wrap justify-between gap-x-3"><b className="font-semibold">{row.product}</b>
                      <span className="text-xs text-ink-soft"><span className="code">{row.receiptRef}</span> · {plural(row.quantity, "piece")} · {vendorDate(row.receivedAt)}</span></p>
                    <ol className="relative mt-2 grid grid-cols-3 before:absolute before:top-[7px] before:right-[33%] before:left-2 before:h-0.5 before:bg-line-strong" aria-label={`${row.receiptRef} progress`}>
                      <Step state="done" title="Received" text={"at " + row.location} />
                      <Step state={stage.billed} title="Billed" text={stage.billedText} />
                      <Step state={stage.paid} title="Paid" text={stage.paidText} />
                    </ol>
                  </li>
                );
              })}
            </ul>
          ) : <p className="border-t border-line px-5 py-4 text-sm text-ink-soft">No deliveries yet.</p>}
        </section>
      </div>
    </>
  );
}
