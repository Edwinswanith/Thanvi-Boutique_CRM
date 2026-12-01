import Link from "next/link";
import type { ReactNode } from "react";
import { StatusBadge } from "@/components/admin/ui";
import { formatINR } from "@/lib/money";
import { STATUS_LABEL } from "@/lib/pieceLabels";
import type { ItemStatus } from "@/models/Item";
import type { ProductMovement, ProductReceipt } from "@/server/services/productHistory";
import type { ProductInventory, StatusCounts } from "@/server/services/productInventory";
import { ReprintButton } from "./ReprintDialog";

export const when = (at: string) => new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true,
}).format(new Date(at));

const CARDS: { status: ItemStatus; tone: string }[] = [
  { status: "available", tone: "text-leaf" }, { status: "reserved", tone: "text-gold" },
  { status: "in_transit", tone: "text-ink" }, { status: "sold", tone: "text-ink-soft" },
];
const EXTRA: ItemStatus[] = ["damaged", "missing", "returned", "rented", "stitching"];

export function ProductHeader({ inventory, backHref }: { inventory: ProductInventory; backHref: string }) {
  const { product, totals, scope } = inventory;
  const extras = EXTRA.filter((status) => totals[status] > 0);
  const facts: [string, ReactNode][] = [
    ["SKU", <span key="sku" className="code font-semibold text-gold">{product.sku}</span>], ["Category", product.category],
    ["Colour", product.color || "—"], ["Fabric", product.fabric || "—"],
    ["MRP", <span key="mrp" className="code">{formatINR(product.mrp)}</span>], ["HSN", <span key="hsn" className="code">{product.hsn}</span>],
    ...(product.costPrice !== null ? [["Cost price", <span key="cost" className="code">{formatINR(product.costPrice)}</span>] as [string, ReactNode]] : []),
  ];
  return (
    <header className="rise mb-6 space-y-5">
      <Link href={backHref} className="inline-flex min-h-9 items-center gap-1 text-sm text-ink-soft hover:text-ink">‹ Back to products</Link>
      <div className="flex flex-wrap gap-5">
        <div className="h-36 w-28 shrink-0 overflow-hidden rounded-md bg-gold-wash">
          {product.photoIds[0] ? (
            // eslint-disable-next-line @next/next/no-img-element -- authenticated GridFS photo
            <img src={`/api/uploads/${product.photoIds[0]}`} alt={product.name} className="h-full w-full object-cover" />
          ) : <div className="flex h-full items-center justify-center text-xs text-gold">No photo</div>}
        </div>
        <div className="min-w-0 flex-1">
          <p className="code text-[11px] uppercase tracking-[0.28em] text-gold">Inventory · Product</p>
          <h1 className="display mt-1 text-3xl font-light break-words sm:text-4xl">{product.name}</h1>
          <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-3 lg:grid-cols-4">
            {facts.map(([label, value]) => (
              <div key={label}><dt className="text-xs text-ink-soft">{label}</dt><dd>{value}</dd></div>
            ))}
          </dl>
        </div>
      </div>
      <div>
        <p className="mb-2 text-xs text-ink-soft" data-testid="stock-scope">
          {scope.kind === "company" ? "Quantities across all locations (company-wide)." : `Quantities at your assigned locations: ${scope.locations.join(", ")}.`}
        </p>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {CARDS.map(({ status, tone }) => (
            <div key={status} className="panel px-4 py-3" data-testid={`count-${status}`}>
              <p className="label mb-1">{STATUS_LABEL[status]}</p>
              <p className={"code text-2xl font-semibold " + tone}>{totals[status]}</p>
            </div>
          ))}
        </div>
        {extras.length > 0 && (
          <p className="mt-2 flex flex-wrap gap-2 text-xs">
            {extras.map((status) => <StatusBadge key={status} status={status} label={`${STATUS_LABEL[status]}: ${totals[status]}`} />)}
          </p>
        )}
      </div>
    </header>
  );
}

const onHand = (c: StatusCounts) => c.available + c.reserved + c.damaged + c.returned;

export function OverviewPanel({ inventory }: { inventory: ProductInventory }) {
  const { product, locations } = inventory;
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_18rem]">
      <section className="panel p-4 sm:p-5" aria-labelledby="distribution">
        <h2 className="display mb-3 text-xl" id="distribution">Stock by location</h2>
        {!locations.length && <p className="text-sm text-ink-soft">No pieces at your locations.</p>}
        <ul className="divide-y divide-line">
          {locations.map((loc) => (
            <li key={loc.id} className="py-3 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="font-semibold">{loc.name} <span className="code text-xs text-ink-soft">{loc.code}</span></p>
                <p className="text-sm"><span className="code font-semibold text-leaf">{loc.counts.available}</span> available · <span className="code">{onHand(loc.counts)}</span> on hand</p>
              </div>
              <p className="mt-1 flex flex-wrap gap-1.5 text-xs">
                {(Object.keys(loc.counts) as ItemStatus[]).filter((s) => loc.counts[s] > 0).map((s) => (
                  <StatusBadge key={s} status={s} label={`${STATUS_LABEL[s]} ${loc.counts[s]}`} />
                ))}
              </p>
              {loc.bins.length > 0 && (
                <p className="mt-1.5 text-xs text-ink-soft">
                  Bins: {loc.bins.map((b) => <span key={b.code || "none"} className="mr-2"><span className="code text-ink">{b.code || "Not shelved"}</span> ({b.pieces})</span>)}
                </p>
              )}
            </li>
          ))}
        </ul>
      </section>
      <section className="panel h-fit p-4 text-sm sm:p-5" aria-labelledby="product-master">
        <h2 className="display mb-3 text-xl" id="product-master">Product details</h2>
        <dl className="space-y-2">
          <div><dt className="text-xs text-ink-soft">Registered</dt><dd>{when(product.createdAt)}</dd></div>
          <div><dt className="text-xs text-ink-soft">Description</dt><dd className="whitespace-pre-wrap">{product.description || "—"}</dd></div>
        </dl>
      </section>
    </div>
  );
}

export function ReceiptsPanel({ receipts, canPrint }: { receipts: ProductReceipt[]; canPrint: boolean }) {
  return (
    <section className="panel overflow-x-auto" aria-label="Receipt history">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-line-strong text-left text-[11px] uppercase tracking-wider text-ink-soft">
            <th className="px-4 py-3 font-semibold">Receipt</th><th className="px-3 py-3 font-semibold">Vendor</th>
            <th className="px-3 py-3 text-right font-semibold">Qty</th><th className="px-3 py-3 font-semibold">Received at</th>
            <th className="px-3 py-3 font-semibold">Date and time</th><th className="px-3 py-3 font-semibold">Received by</th>
            <th className="px-4 py-3 text-right font-semibold"><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {receipts.map((r) => (
            <tr key={r.receiptRef} className="border-b border-line/70 last:border-0" data-testid="receipt-row">
              <td className="code px-4 py-2.5 font-semibold">{r.receiptRef}</td>
              <td className="px-3 py-2.5">{r.vendor}</td>
              <td className="code px-3 py-2.5 text-right">{r.quantity}</td>
              <td className="px-3 py-2.5">{r.location}</td>
              <td className="px-3 py-2.5 whitespace-nowrap">{when(r.receivedAt)}</td>
              <td className="px-3 py-2.5">{r.receivedBy}</td>
              <td className="px-4 py-2.5">
                <div className="flex items-center justify-end gap-3 whitespace-nowrap">
                  {canPrint && (
                    <ReprintButton request={{ source: "receipt", receiptRef: r.receiptRef }} disabled={!r.reprintable}
                      className="text-xs font-semibold underline-offset-4 hover:underline disabled:text-ink-soft disabled:no-underline"
                      label={r.reprintable ? `Reprint ${r.reprintable} label${r.reprintable === 1 ? "" : "s"}` : "No printable pieces"} />
                  )}
                  <Link className="text-xs font-semibold text-gold underline-offset-4 hover:underline" href={`/admin/inventory/receipts/${encodeURIComponent(r.receiptRef)}`}
                    aria-label={`View receipt ${r.receiptRef}`}>View receipt ›</Link>
                </div>
              </td>
            </tr>
          ))}
          {!receipts.length && <tr><td colSpan={7} className="px-4 py-8 text-center text-ink-soft">No goods receipts at your locations for this product.</td></tr>}
        </tbody>
      </table>
    </section>
  );
}

export function MovementsPanel({ rows, pager }: { rows: ProductMovement[]; pager: ReactNode }) {
  return (
    <section className="panel" aria-label="Stock movements">
      <ol className="divide-y divide-line">
        {rows.map((m) => (
          <li key={`${m.at}-${m.type}-${m.reference}-${m.from}-${m.to}`} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3 text-sm" data-testid="movement-row">
            <div className="min-w-0">
              <p className="font-semibold">{m.label} <span className="code ml-1 font-normal text-ink-soft">× {m.quantity}</span></p>
              <p className="text-ink-soft">{m.from && m.to && m.from !== m.to ? `${m.from} → ${m.to}` : m.to || m.from || "—"}
                {m.fromStatus && m.toStatus && m.fromStatus !== m.toStatus ? ` · ${STATUS_LABEL[m.fromStatus as ItemStatus] ?? m.fromStatus} → ${STATUS_LABEL[m.toStatus as ItemStatus] ?? m.toStatus}` : ""}</p>
              <p className="code mt-0.5 break-words text-xs text-ink-soft">{m.codes.slice(0, 6).join(", ")}{m.codes.length > 6 ? ` +${m.codes.length - 6} more` : ""}</p>
            </div>
            <div className="text-right text-xs">
              {m.reference && (m.href ? <Link className="code font-semibold text-gold underline-offset-4 hover:underline" href={m.href}>{m.reference}</Link>
                : <span className="code font-semibold">{m.reference}</span>)}
              <p className="text-ink-soft">{when(m.at)}</p>
              <p className="text-ink-soft">{m.actor}</p>
            </div>
          </li>
        ))}
        {!rows.length && <li className="px-4 py-8 text-center text-sm text-ink-soft">No stock movements at your locations yet.</li>}
      </ol>
      {pager}
    </section>
  );
}
