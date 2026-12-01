import type { Metadata } from "next";
import Link from "next/link";
import { Forbidden, PageHeader } from "@/components/admin/PageHeader";
import { formatINR } from "@/lib/money";
import { pageActor } from "@/server/page";
import { listProductPage } from "@/server/services/stock";

export const metadata: Metadata = { title: "Products" };

export default async function ProductsPage({ searchParams }: { searchParams: Promise<{ q?: string; page?: string }> }) {
  const { actor, allowed } = await pageActor("products.view");
  if (!allowed || !can(actor, "inventory.view")) return <Forbidden />;
  const params = await searchParams;
  const q = typeof params.q === "string" ? params.q : "";
  const { rows: products, total, page, limit } = await listProductPage(actor, q, Number(params.page));
  const pages = Math.max(1, Math.ceil(total / limit));
  const showCost = actor.role.confidential;
  const detailHref = (id: string) => `/admin/inventory/products/${id}` + (q ? `?back=${encodeURIComponent(q)}` : "");
  const listHref = (next: number) => "/admin/inventory/products?" + new URLSearchParams({ ...(q ? { q } : {}), page: String(next) });
  return (
    <>
      <PageHeader eyebrow="Inventory · Catalogue" title="Products" description="Every SKU received, with how many pieces are available and sold at your locations." />
      <form className="rise mb-4 flex gap-2" action="/admin/inventory/products">
        <input name="q" defaultValue={q} className="field max-w-sm" placeholder="Search SKU, name or category" aria-label="Search products" />
        <button className="btn btn-ghost">Search</button>
      </form>
      <div className="panel rise rise-1 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line-strong text-left text-[11px] uppercase tracking-wider text-ink-soft">
              <th className="px-5 py-3 font-semibold">Product</th>
              <th className="px-3 py-3 font-semibold">HSN</th>
              <th className="px-3 py-3 text-right font-semibold">MRP</th>
              {showCost && <th className="px-3 py-3 text-right font-semibold">Cost</th>}
              <th className="px-3 py-3 text-right font-semibold">Available</th>
              <th className="px-3 py-3 text-right font-semibold">Sold</th>
              <th className="px-5 py-3 text-right font-semibold"><span className="sr-only">Details</span></th>
            </tr>
          </thead>
          <tbody>
            {products.map((p) => (
              <tr key={p.id} className="relative border-b border-line/70 last:border-0 hover:bg-gold-wash/35" data-testid="product-row">
                <td className="px-5 py-2.5">
                  <div className="flex items-center gap-3">
                    <div className="h-12 w-9 shrink-0 overflow-hidden rounded bg-gold-wash">
                      {/* eslint-disable-next-line @next/next/no-img-element -- authenticated GridFS photo */}
                      {p.photoId && <img src={`/api/uploads/${p.photoId}?size=thumb`} alt="" loading="lazy" className="h-full w-full object-cover" />}
                    </div>
                    <div>
                      {/* The name link stretches over the whole row, so the row is one large click target. */}
                      <Link href={detailHref(p.id)} className="font-semibold underline-offset-4 after:absolute after:inset-0 after:content-[''] hover:underline focus-visible:outline-none focus-visible:after:rounded focus-visible:after:ring-2 focus-visible:after:ring-gold-bright">
                        {p.name}
                      </Link>
                      <p className="text-xs text-ink-soft"><span className="code text-gold">{p.sku}</span> · {p.category}</p>
                    </div>
                  </div>
                </td>
                <td className="code px-3">{p.hsn}</td>
                <td className="code px-3 text-right">{formatINR(p.mrp)}</td>
                {showCost && <td className="code px-3 text-right">{p.costPrice === null ? "—" : formatINR(p.costPrice)}</td>}
                <td className="code px-3 text-right">{p.available}</td>
                <td className="code px-3 text-right">{p.sold}</td>
                <td className="px-5 text-right">
                  <span aria-hidden="true" className="whitespace-nowrap text-xs font-semibold text-gold">View details ›</span>
                </td>
              </tr>
            ))}
            {!products.length && (
              <tr><td colSpan={showCost ? 7 : 6} className="px-5 py-10 text-center text-ink-soft">No matching products at your locations. <Link className="underline" href="/admin/inventory">Back to stock</Link>.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      {pages > 1 && <nav aria-label="Product pages" className="mt-4 flex items-center justify-end gap-3 text-sm">
        {page > 1 && <Link className="btn btn-ghost" href={listHref(page - 1)}>Previous</Link>}
        <span>Page {page} of {pages}</span>
        {page < pages && <Link className="btn btn-ghost" href={listHref(page + 1)}>Next</Link>}
      </nav>}
    </>
  );
}
import { can } from "@/server/actor";
