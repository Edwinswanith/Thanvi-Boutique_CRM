import type { Metadata } from "next";
import { Forbidden, PageHeader } from "@/components/admin/PageHeader";
import {
  InvoiceTable, VendorMetrics, VendorPagination, VendorUnassigned, vendorAmount, vendorPage,
} from "@/components/admin/vendor/VendorWorkspace";
import { pageActor } from "@/server/page";
import { getVendorInvoices } from "@/server/services/vendorPortal";

export const metadata: Metadata = { title: "Payments" };

export default async function VendorPaymentsPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const { actor } = await pageActor();
  if (actor.role.slug !== "vendor") return <Forbidden />;
  const page = vendorPage((await searchParams).page);
  const data = await getVendorInvoices(actor, page);
  if (!data) return <VendorUnassigned title="Payments" />;
  return (
    <>
      <PageHeader title="Payments" description="Open an invoice to see the payments recorded against it." />
      <VendorMetrics label="Invoice totals" values={[
        { label: "Recorded invoice value", value: vendorAmount(data.totals.billed) },
        { label: "Amount paid", value: vendorAmount(data.totals.paid) },
        { label: "Outstanding payment", value: vendorAmount(data.totals.outstanding) },
      ]} />
      {data.totals.samples > 0 && <p className="mb-4 text-xs text-ink-soft">Invoice totals include sample invoices.</p>}
      <InvoiceTable rows={data.rows} />
      <VendorPagination page={page} total={data.total} href="/admin/vendor/payments" />
    </>
  );
}
