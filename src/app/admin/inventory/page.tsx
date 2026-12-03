import type { Metadata } from "next";
import Link from "next/link";
import { Forbidden, PageHeader } from "@/components/admin/PageHeader";
import { can } from "@/server/actor";
import { pageActor } from "@/server/page";
import { listProductPage, stockSummary, type StockRow } from "@/server/services/stock";
import { ScanLookup } from "./ScanLookup";

export const metadata: Metadata = { title: "Inventory" };

const COLUMNS = [
  ["available", "Available"],
  ["reserved", "On hold"],
  ["in_transit", "Incoming"],
  ["sold", "Sold"],
  ["damaged", "Damaged"],
  ["returned", "Returned"],
  ["missing", "Missing"],
] as const;

export default async function InventoryPage({ searchParams }: { searchParams: Promise<{ location?: string; q?: string; productPage?: string }> }) {
  const { actor, allowed } = await pageActor("inventory.view");
  if (!allowed) return <Forbidden />;
  const [allRows, params] = await Promise.all([stockSummary(actor), searchParams]);
  const selected = allRows.find((row) => row.locationId === params.location);
  const rows = selected ? [selected] : allRows;
  const total = (k: (typeof COLUMNS)[number][0]) => rows.reduce((a, r) => a + r.counts[k], 0);
  const godown = rows.length === 1 && rows[0].type === "godown" ? rows[0] : null;
  const canViewProducts = can(actor, "products.view");
  const q = typeof params.q === "string" ? params.q.slice(0, 80) : "";
  const available = godown && canViewProducts
    ? await listProductPage(actor, "", Number(params.productPage), { availableAt: godown.locationId })
    : null;

  return (
    <>
      <PageHeader title="Stock" description="Find products, locate individual pieces and check stock at your locations." />

      <section id="find" aria-labelledby="find-heading" className="panel rise rise-1 mb-8 p-6">
        <h2 id="find-heading" className="display mb-3 text-xl">Find product or piece</h2>
        <ScanLookup initialQuery={q} />
      </section>

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        {allRows.length > 1 && (
          <form action="/admin/inventory" className="flex items-center gap-2">
            <select aria-label="Stock location" name="location" className="field" defaultValue={selected?.locationId ?? ""}>
              <option value="">All assigned locations</option>
              {allRows.map((row) => <option key={row.locationId} value={row.locationId}>{row.name}</option>)}
            </select>
            <button className="btn btn-ghost">Apply</button>
          </form>
        )}
        <div className="flex flex-wrap gap-2">
          {canViewProducts && <Link className="btn btn-ghost" href="/admin/inventory/products">Stock by product</Link>}
          {rows.some((row) => row.type !== "online") && <Link className="btn btn-ghost" href={selected ? `/admin/inventory/storage?location=${selected.locationId}` : "/admin/inventory/storage"}>Storage bins</Link>}
        </div>
      </div>

      <section className="mb-8 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-4">
        {[
          ["Available", total("available")],
          ["On hand", total("available") + total("reserved") + total("damaged") + total("returned")],
          ["Incoming (in transit)", total("in_transit")],
          ["Sold", total("sold")],
        ].map(([label, value]) => (
          <div key={label} className="bg-card px-5 py-4">
            <p className="display text-3xl font-light">{value}</p>
            <p className="mt-1 text-xs uppercase tracking-[0.14em] text-ink-soft">{label}</p>
          </div>
        ))}
      </section>
      {!rows.length && <p className="panel mb-4 px-5 py-4 text-sm text-ink-soft">Ask your administrator to assign a stock location.</p>}

      <section className="panel rise rise-3 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line-strong text-left text-[11px] uppercase tracking-wider text-ink-soft">
              <th className="px-5 py-3 font-semibold">Location</th>
              {COLUMNS.map(([, label]) => <th key={label} className="px-3 py-3 text-right font-semibold">{label}</th>)}
              <th className="px-5 py-3 text-right font-semibold">Unshelved</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.locationId} className="border-b border-line/70 last:border-0">
                <td className="px-5 py-3">
                  <span className="code mr-2 rounded bg-ink px-1.5 py-0.5 text-[11px] text-paper">{r.code}</span>
                  {r.name}
                  <span className="ml-2 text-xs text-ink-soft">{r.type}</span>
                </td>
                {COLUMNS.map(([k]) => <td key={k} className="code px-3 py-3 text-right">{r.counts[k] || "·"}</td>)}
                <td className="px-5 py-3 text-right">
                  {r.unshelved ? <Link className="code text-madder underline-offset-4 hover:underline" href={`/admin/inventory/storage?location=${r.locationId}`}>{r.unshelved}</Link> : <span className="code">·</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {godown && available && <AvailableProducts location={godown} stock={available} q={q} />}
    </>
  );
}

function AvailableProducts({ location, stock, q }: { location: StockRow; stock: Awaited<ReturnType<typeof listProductPage>>; q: string }) {
  const { rows, total, page, limit } = stock;
  const pages = Math.max(1, Math.ceil(total / limit));
  const pageHref = (next: number) => "/admin/inventory?" + new URLSearchParams({
    location: location.locationId, ...(q ? { q } : {}), productPage: String(next),
  }) + "#available-products";
  return (
    <section id="available-products" aria-labelledby="available-products-heading" className="mt-8 scroll-mt-4">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="available-products-heading" className="display text-xl">Available products in {location.name}</h2>
        <p className="text-sm text-ink-soft">{total} {total === 1 ? "product" : "products"}</p>
      </div>
      {rows.length ? (
        <div className="panel overflow-hidden">
          <table className="w-full text-sm" aria-labelledby="available-products-heading">
            <thead>
              <tr className="border-b border-line-strong text-left text-[11px] uppercase tracking-wider text-ink-soft">
                <th scope="col" className="px-4 py-3 font-semibold sm:px-5">Product</th>
                <th scope="col" className="px-4 py-3 text-right font-semibold sm:px-5">Available pieces</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((product) => (
                <tr key={product.id} className="relative">
                  <td className="px-4 py-2.5 sm:px-5">
                    <div className="flex items-center gap-3">
                      <div className="h-12 w-9 shrink-0 overflow-hidden rounded bg-gold-wash" aria-hidden="true">
                        {/* eslint-disable-next-line @next/next/no-img-element -- authenticated GridFS photo */}
                        {product.photoId && <img src={`/api/uploads/${product.photoId}?size=thumb`} alt="" loading="lazy" className="h-full w-full object-cover" />}
                      </div>
                      <div className="min-w-0 break-words">
                        <Link href={`/admin/inventory/products/${product.id}?tab=pieces&location=${location.locationId}&status=available`}
                          className="font-semibold underline-offset-4 after:absolute after:inset-0 hover:underline focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-gold">
                          {product.name}
                        </Link>
                        <p className="code text-xs text-ink-soft">{product.sku}</p>
                      </div>
                    </div>
                  </td>
                  <td className="code px-4 text-right sm:px-5">{product.available}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="panel px-5 py-4 text-sm text-ink-soft">
          {total ? <Link className="underline" href={pageHref(1)}>See available products</Link> : "No available pieces at this godown."}
        </p>
      )}
      {rows.length > 0 && pages > 1 && (
        <nav aria-label="Available product pages" className="mt-4 flex flex-wrap items-center justify-end gap-3 text-sm">
          {page > 1 && <Link className="btn btn-ghost" href={pageHref(page - 1)}>Previous</Link>}
          <span>Page {page} of {pages}</span>
          {page < pages && <Link className="btn btn-ghost" href={pageHref(page + 1)}>Next</Link>}
        </nav>
      )}
    </section>
  );
}
