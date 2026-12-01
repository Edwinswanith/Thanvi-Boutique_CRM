import Link from "next/link";
import { PageHeader } from "@/components/admin/PageHeader";
import { getVendorDashboard } from "@/server/services/vendorPortal";
import type { Actor } from "@/server/actor";
import { DeliveryTable, VendorMetrics, VendorUnassigned, vendorAmount } from "./VendorWorkspace";

export async function VendorHome({ actor }: { actor: Actor }) {
  const data = await getVendorDashboard(actor);
  if (!data) return <VendorUnassigned title="Vendor dashboard" />;
  const { supplierName, deliveries, invoices } = data;
  return (
    <>
      <PageHeader title="Vendor dashboard" description={supplierName} />
      <nav aria-label="Supplier shortcuts" className="mb-6 flex flex-wrap gap-2">
        <Link href="/admin/vendor/deliveries" className="btn btn-primary">View deliveries</Link>
        <Link href="/admin/vendor/payments" className="btn btn-ghost">View payments</Link>
      </nav>
      <VendorMetrics label="Supplier summary" values={[
        { label: "Total deliveries", value: deliveries.totals.deliveries },
        { label: "Pieces received", value: deliveries.totals.pieces },
        { label: "Recorded invoice value", value: vendorAmount(invoices.billed) },
        { label: "Amount paid", value: vendorAmount(invoices.paid) },
        { label: "Outstanding payment", value: vendorAmount(invoices.outstanding) },
      ]} />
      {invoices.samples > 0 && <p className="mb-5 text-xs text-ink-soft">Invoice totals include sample invoices.</p>}
      {(invoices.overdue > 0 || invoices.drafts > 0) && (
        <section aria-labelledby="vendor-follow-up" className="panel mb-7 flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-5">
          <div>
            <h2 id="vendor-follow-up" className="display text-lg">Payment follow-up</h2>
            {invoices.overdue > 0 && <p className="text-sm text-madder">{invoices.overdue} overdue {invoices.overdue === 1 ? "invoice" : "invoices"}</p>}
            {invoices.drafts > 0 && <p className="text-sm text-ink-soft">{invoices.drafts} {invoices.drafts === 1 ? "invoice awaits" : "invoices await"} an amount</p>}
          </div>
          <Link href="/admin/vendor/payments" className="text-sm font-semibold underline underline-offset-4">Review invoices</Link>
        </section>
      )}
      <section aria-labelledby="vendor-recent-deliveries">
        <h2 id="vendor-recent-deliveries" className="display mb-3 text-xl">Recent deliveries</h2>
        <DeliveryTable rows={deliveries.rows} />
      </section>
    </>
  );
}
