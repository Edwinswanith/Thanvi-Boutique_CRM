import type { Metadata } from "next";
import Link from "next/link";
import { Forbidden, PageHeader } from "@/components/admin/PageHeader";
import { CatalogStatusBadge, webQuantity } from "@/components/admin/catalog/CatalogStatus";
import { formatINR } from "@/lib/money";
import { pageActor } from "@/server/page";
import { listCatalog, type CatalogStatus } from "@/server/services/catalog";

export const metadata: Metadata = { title: "Online catalog" };

const TABS: { key: "all" | CatalogStatus; label: string }[] = [
  { key: "all", label: "All products" },
  { key: "published", label: "Live on website" },
  { key: "draft", label: "Drafts" },
  { key: "unlisted", label: "Not on website" },
];

const AVAILABILITY = [
  { key: "all", label: "All WEB stock" },
  { key: "in-stock", label: "In stock at WEB" },
  { key: "out-of-stock", label: "No available WEB stock" },
] as const;
const PAGE_SIZE = 40;
const ACTIONS: Record<CatalogStatus, string> = { published: "Edit listing", draft: "Continue editing", unlisted: "Prepare listing" };

export default async function CatalogPage({ searchParams }: {
  searchParams: Promise<{ q?: string; status?: string; availability?: string; page?: string }>;
}) {
  const { actor, allowed } = await pageActor("catalog.view");
  if (!allowed) return <Forbidden />;
  const sp = await searchParams;
  const status = TABS.find((tab) => tab.key === sp.status)?.key ?? "all";
  const availability = AVAILABILITY.find((option) => option.key === sp.availability)?.key ?? "all";
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 80) : "";
  const askedPage = Number(sp.page);
  const page = Number.isSafeInteger(askedPage) && askedPage > 0 && askedPage <= 100_000 ? askedPage : 1;
  const { rows, counts, total } = await listCatalog(actor, { q, status, availability, page, limit: PAGE_SIZE });
  const href = (s: typeof status, p = 1) => {
    const params = new URLSearchParams({
      ...(q ? { q } : {}), ...(s !== "all" ? { status: s } : {}),
      ...(availability !== "all" ? { availability } : {}), ...(p > 1 ? { page: String(p) } : {}),
    });
    return params.size ? `/admin/catalog?${params}` : "/admin/catalog";
  };

  return (
    <>
      <PageHeader
        eyebrow="Website · Content"
        title="Online catalog"
        description="Find product designs by name or SKU, then filter by publishing status or available WEB stock."
        actions={<Link href="/shop" target="_blank" rel="noopener" className="btn btn-ghost">View website</Link>}
      />

      <div className="mb-6 space-y-4">
        <nav className="flex gap-1 overflow-x-auto border-b border-line" aria-label="Filter by status">
          {TABS.map((t) => (
            <Link key={t.key} href={href(t.key)} aria-current={status === t.key ? "page" : undefined}
              className={`flex items-center gap-2 border-b-2 px-4 py-2 text-sm whitespace-nowrap transition-colors ${status === t.key ? "border-gold font-semibold" : "border-transparent text-ink-soft hover:text-ink"}`}>
              {t.label}
              <span className="code rounded-full bg-ink/6 px-1.5 text-[11px]">{counts[t.key]}</span>
            </Link>
          ))}
        </nav>
        <form action="/admin/catalog" className="flex flex-wrap items-end gap-3">
          {status !== "all" && <input type="hidden" name="status" value={status} />}
          <label className="min-w-40 grow text-sm font-semibold sm:max-w-xs">
            Search catalog
            <input name="q" defaultValue={q} maxLength={80} className="field mt-1" placeholder="Name or SKU" />
          </label>
          <label className="min-w-40 grow text-sm font-semibold sm:max-w-xs">
            WEB stock
            <select name="availability" defaultValue={availability} className="field mt-1">
              {AVAILABILITY.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}
            </select>
          </label>
          <button className="btn btn-ghost">Apply filters</button>
        </form>
      </div>

      {rows.length === 0 ? (
        <div className="panel p-10 text-center text-sm text-ink-soft">
          {counts.all === 0 && !q && availability === "all"
            ? "Products appear here once stock is received at a godown."
            : "No designs match these filters. Try a different status or WEB stock filter."}
        </div>
      ) : (
        <ul aria-label="Catalog products" className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {rows.map((r, i) => (
            <li key={r.productId} className="rise" style={{ animationDelay: `${Math.min(i, 12) * 30}ms` }}>
              <Link href={`/admin/catalog/${r.productId}`} className="group flex h-full flex-col overflow-hidden rounded-lg border border-line bg-card transition-all hover:-translate-y-0.5 hover:border-gold-bright hover:shadow-[0_14px_30px_-20px_rgba(37,36,43,.5)]">
                <div className="relative aspect-[3/4] shrink-0 overflow-hidden bg-gold-wash">
                  {r.coverPhotoId ? (
                    // eslint-disable-next-line @next/next/no-img-element -- authenticated GridFS photo
                    <img src={`/api/catalog/photos/${r.coverPhotoId}?size=thumb`} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover object-top transition-transform duration-500 group-hover:scale-[1.03]" />
                  ) : (
                    <div className="absolute inset-0 grid place-items-center text-xs text-ink-soft">No photo yet</div>
                  )}
                  <div className="absolute top-2 left-2"><CatalogStatusBadge status={r.status} /></div>
                </div>
                <div className="flex flex-1 flex-col p-3">
                  <p className="break-words text-sm font-semibold">{r.name}</p>
                  <p className="mt-0.5 flex flex-wrap justify-between gap-x-2 text-xs text-ink-soft">
                    <span className="code break-all text-gold">{r.sku}</span>
                    <span>MRP <span className="code whitespace-nowrap">{formatINR(r.mrp)}</span></span>
                  </p>
                  <p className="mt-2 text-xs text-ink-soft">{webQuantity(r.availableQuantity)}</p>
                  {r.status === "published" && r.availableQuantity === 0 && <p className="text-xs font-semibold text-madder">Out of stock</p>}
                  <p className="mt-auto pt-2 text-xs font-semibold text-ink group-hover:text-gold">{ACTIONS[r.status]}</p>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {(page > 1 || page * PAGE_SIZE < total) && (
        <nav aria-label="Catalog pages" className="mt-5 flex flex-wrap items-center gap-4 text-sm">
          {page > 1 && <Link href={href(status, page - 1)} className="underline">Previous page</Link>}
          <span>Page {page} of {Math.max(1, Math.ceil(total / PAGE_SIZE))}</span>
          {page * PAGE_SIZE < total && <Link href={href(status, page + 1)} className="underline">Next page</Link>}
        </nav>
      )}
    </>
  );
}
