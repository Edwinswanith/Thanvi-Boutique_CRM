import Link from "next/link";
import { PageHeader } from "@/components/admin/PageHeader";
import { Notice, StatusBadge } from "@/components/admin/ui";
import { formatINR } from "@/lib/money";
import { BILL_STATUS_LABELS } from "@/lib/payables";
import { VENDOR_PAGE_SIZE, type VendorDelivery, type VendorInvoice } from "@/server/services/vendorPortal";

const day = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" });
export const vendorDate = (value: string | null) => value ? day.format(new Date(value)) : "—";
export const vendorAmount = (value: number | null) => value === null ? "—" : formatINR(value);

export function VendorUnassigned({ title }: { title: string }) {
  return (
    <>
      <PageHeader title={title} />
      <Notice kind="warn">Your supplier account needs setup. Ask the boutique team to link this login to your supplier record.</Notice>
    </>
  );
}

export function EmptyVendorRecords({ children }: { children: React.ReactNode }) {
  return <p className="panel px-5 py-6 text-sm text-ink-soft">{children}</p>;
}

export function VendorMetrics({ values, label }: { values: { label: string; value: number | string }[]; label: string }) {
  return (
    <dl aria-label={label} className="mb-6 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line md:grid-cols-3 xl:grid-cols-none xl:grid-flow-col xl:auto-cols-fr">
      {values.map((entry) => (
        <div key={entry.label} className="min-w-0 bg-card px-4 py-4 sm:px-5">
          <dt className="text-sm text-ink-soft">{entry.label}</dt>
          <dd className="display mt-1 break-words text-2xl">{entry.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function VendorPagination({ page, total, href }: { page: number; total: number; href: string }) {
  const pages = Math.max(1, Math.ceil(total / VENDOR_PAGE_SIZE));
  if (page === 1 && pages === 1) return null;
  return (
    <nav aria-label="Pages" className="mt-4 flex flex-wrap items-center gap-4 text-sm">
      {page > 1 && <Link className="underline" href={page === 2 ? href : `${href}?page=${page - 1}`}>Previous page</Link>}
      <span>Page {page} of {pages}</span>
      {page < pages && <Link className="underline" href={`${href}?page=${page + 1}`}>Next page</Link>}
    </nav>
  );
}

export function vendorPage(value?: string) {
  const page = Number(value);
  return Number.isSafeInteger(page) && page > 0 && page <= 100_000 ? page : 1;
}

export function DeliveryTable({ rows }: { rows: VendorDelivery[] }) {
  if (!rows.length) return <EmptyVendorRecords>Confirmed deliveries will appear here when the boutique receives your stock.</EmptyVendorRecords>;
  return (
    <div className="panel overflow-x-auto">
      <table aria-label="Confirmed deliveries" className="w-full min-w-[40rem] text-sm">
        <thead className="border-b border-line-strong text-left text-xs text-ink-soft">
          <tr>
            {["Receipt", "Received on", "Receiving location", "Product", "Pieces", "Status"].map((label) => (
              <th key={label} scope="col" className="px-4 py-3 font-semibold">{label}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((row) => (
            <tr key={row.receiptRef + "/" + row.sku}>
              <td className="code whitespace-nowrap px-4 py-3 font-semibold">{row.receiptRef}</td>
              <td className="whitespace-nowrap px-4 py-3">{vendorDate(row.receivedAt)}</td>
              <td className="px-4 py-3">{row.location}</td>
              <td className="px-4 py-3">{row.product}<span className="code block text-xs text-ink-soft">{row.sku}</span></td>
              <td className="code px-4 py-3">{row.quantity}</td>
              <td className="px-4 py-3"><StatusBadge status="received" label="Received" /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function VendorInvoiceStatus({ invoice }: { invoice: VendorInvoice }) {
  return (
    <div className="flex flex-wrap items-center gap-1 whitespace-nowrap">
      <StatusBadge status={invoice.status === "partial" || invoice.status === "draft" ? "open" : invoice.status}
        label={invoice.status === "draft" ? "Amount pending" : BILL_STATUS_LABELS[invoice.status]} />
      {invoice.overdue && <span className="text-xs font-semibold text-madder">Overdue</span>}
    </div>
  );
}

export function InvoiceTable({ rows }: { rows: VendorInvoice[] }) {
  if (!rows.length) return <EmptyVendorRecords>Your invoices and payment history will appear here once the boutique records them.</EmptyVendorRecords>;
  return (
    <div className="panel overflow-x-auto">
      <table aria-label="Supplier invoices" className="w-full min-w-[52rem] text-sm">
        <thead className="border-b border-line-strong text-left text-xs text-ink-soft">
          <tr>
            {["Invoice", "Invoice date", "Amount", "Paid", "Outstanding", "Last payment", "Status"].map((label) => (
              <th key={label} scope="col" className="px-4 py-3 font-semibold">{label}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((invoice) => (
            <tr key={invoice.id}>
              <td className="px-4 py-3">
                <Link className="code font-semibold underline underline-offset-4" href={`/admin/vendor/payments/${invoice.id}`}>{invoice.reference}</Link>
                {invoice.sample && <span className="block text-xs text-ink-soft">Sample invoice</span>}
              </td>
              <td className="whitespace-nowrap px-4 py-3">{vendorDate(invoice.billDate)}</td>
              <td className="code whitespace-nowrap px-4 py-3">{vendorAmount(invoice.amount)}</td>
              <td className="code whitespace-nowrap px-4 py-3">{vendorAmount(invoice.paid)}</td>
              <td className="code whitespace-nowrap px-4 py-3 font-semibold">{vendorAmount(invoice.outstanding)}</td>
              <td className="whitespace-nowrap px-4 py-3">{vendorDate(invoice.lastPaymentAt)}</td>
              <td className="px-4 py-3"><VendorInvoiceStatus invoice={invoice} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
