import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Forbidden, PageHeader } from "@/components/admin/PageHeader";
import {
  EmptyVendorRecords, VendorInvoiceStatus, VendorMetrics, VendorUnassigned, vendorAmount, vendorDate,
} from "@/components/admin/vendor/VendorWorkspace";
import { AppError } from "@/lib/api";
import { PAYMENT_MODE_LABELS } from "@/lib/payables";
import { pageActor } from "@/server/page";
import { getVendorInvoice } from "@/server/services/vendorPortal";

export const metadata: Metadata = { title: "Supplier invoice" };

export default async function VendorInvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { actor } = await pageActor();
  if (actor.role.slug !== "vendor") return <Forbidden />;
  const data = await getVendorInvoice(actor, (await params).id).catch((error: unknown) => {
    if (error instanceof AppError && error.status === 404) notFound();
    throw error;
  });
  if (!data) return <VendorUnassigned title="Payments" />;
  const { invoice, payments } = data;
  return (
    <>
      <Link href="/admin/vendor/payments" className="mb-3 inline-block text-sm underline underline-offset-4">Back to payments</Link>
      <PageHeader title={invoice.reference} description={invoice.sample ? "Sample invoice" : "Supplier invoice"}
        actions={<VendorInvoiceStatus invoice={invoice} />} />
      <VendorMetrics label="Invoice amounts" values={[
        { label: "Invoice amount", value: vendorAmount(invoice.amount) },
        { label: "Amount paid", value: vendorAmount(invoice.paid) },
        { label: "Outstanding payment", value: vendorAmount(invoice.outstanding) },
      ]} />
      <dl className="mb-7 flex flex-wrap gap-x-6 gap-y-2 text-sm">
        <div><dt className="text-xs text-ink-soft">Invoice date</dt><dd>{vendorDate(invoice.billDate)}</dd></div>
        {invoice.amount !== null && <div><dt className="text-xs text-ink-soft">Due date</dt><dd>{vendorDate(invoice.dueDate)}</dd></div>}
        {invoice.receiptRef && <div><dt className="text-xs text-ink-soft">Receipt reference</dt><dd className="code">{invoice.receiptRef}</dd></div>}
      </dl>
      <section aria-labelledby="payment-history">
        <h2 id="payment-history" className="display mb-3 text-xl">Payment history</h2>
        {payments.length ? (
          <div className="panel overflow-x-auto">
            <table aria-label="Recorded payments" className="w-full min-w-[32rem] text-sm">
              <thead className="border-b border-line-strong text-left text-xs text-ink-soft">
                <tr>
                  {["Date", "Method", "Reference", "Amount"].map((label) => <th key={label} scope="col" className="px-4 py-3 font-semibold">{label}</th>)}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {payments.map((payment) => (
                  <tr key={payment.id}>
                    <td className="px-4 py-3">{vendorDate(payment.paidAt)}</td>
                    <td className="px-4 py-3">{PAYMENT_MODE_LABELS[payment.mode]}</td>
                    <td className="code px-4 py-3">{payment.reference || "—"}</td>
                    <td className="code whitespace-nowrap px-4 py-3">{vendorAmount(payment.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <EmptyVendorRecords>Payments will appear here when the boutique records them.</EmptyVendorRecords>}
      </section>
    </>
  );
}
