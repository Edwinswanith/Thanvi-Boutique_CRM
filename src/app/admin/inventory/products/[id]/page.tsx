import type { Metadata } from "next";
import Link from "next/link";
import { Forbidden } from "@/components/admin/PageHeader";
import { AppError } from "@/lib/api";
import { STATUS_LABEL } from "@/lib/pieceLabels";
import { ITEM_STATUSES } from "@/models/Item";
import { can } from "@/server/actor";
import { pageActor } from "@/server/page";
import { listProductMovements, listProductReceipts } from "@/server/services/productHistory";
import { canPrintLabels, getProductInventory, listProductPieces } from "@/server/services/productInventory";
import { PieceTable } from "./PieceTable";
import { MovementsPanel, OverviewPanel, ProductHeader, ReceiptsPanel } from "./ProductPanels";

export const metadata: Metadata = { title: "Product inventory" };

const TABS = [
  { key: "overview", label: "Overview" }, { key: "pieces", label: "Individual pieces" },
  { key: "receipts", label: "Receipt history" }, { key: "movements", label: "Stock movements" },
] as const;
type Tab = (typeof TABS)[number]["key"];

type Search = { tab?: string; back?: string; q?: string; location?: string; bin?: string; status?: string; page?: string };

function Pager({ page, pages, href }: { page: number; pages: number; href: (page: number) => string }) {
  if (pages <= 1) return null;
  return (
    <nav aria-label="Pages" className="flex items-center justify-between gap-3 border-t border-line px-4 py-3 text-sm">
      {page > 1 ? <Link className="underline" href={href(page - 1)}>‹ Previous</Link> : <span />}
      <span className="text-ink-soft">Page {page} of {pages}</span>
      {page < pages ? <Link className="underline" href={href(page + 1)}>Next ›</Link> : <span />}
    </nav>
  );
}

export default async function ProductInventoryPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Search> }) {
  const { actor, allowed } = await pageActor("products.view");
  if (!allowed || !can(actor, "inventory.view")) return <Forbidden />;
  const [{ id }, search] = await Promise.all([params, searchParams]);
  const tab: Tab = TABS.some((t) => t.key === search.tab) ? search.tab as Tab : "overview";
  const back = (search.back ?? "").slice(0, 80);
  const backHref = "/admin/inventory/products" + (back ? `?q=${encodeURIComponent(back)}` : "");
  const base = `/admin/inventory/products/${id}`;
  const href = (next: Record<string, string | undefined>) => {
    const query = new URLSearchParams(Object.entries({ back: back || undefined, ...next }).filter((e): e is [string, string] => Boolean(e[1])));
    return base + (query.size ? `?${query}` : "");
  };
  try {
    const inventory = await getProductInventory(actor, id);
    const canPrint = canPrintLabels(actor);
    return (
      <>
        <ProductHeader inventory={inventory} backHref={backHref} />
        <nav aria-label="Product sections" className="no-print mb-5 flex gap-1 overflow-x-auto border-b border-line">
          {TABS.map((t) => (
            <Link key={t.key} href={href({ tab: t.key === "overview" ? undefined : t.key })} aria-current={tab === t.key ? "page" : undefined}
              className={`-mb-px min-h-11 border-b-2 px-4 py-2.5 text-sm whitespace-nowrap ${tab === t.key ? "border-gold font-semibold text-ink" : "border-transparent text-ink-soft hover:text-ink"}`}>
              {t.label}
            </Link>
          ))}
        </nav>
        {tab === "overview" && <OverviewPanel inventory={inventory} />}
        {tab === "pieces" && await piecesTab()}
        {tab === "receipts" && <ReceiptsPanel receipts={await listProductReceipts(actor, id)} canPrint={canPrint} />}
        {tab === "movements" && await movementsTab()}
      </>
    );

    async function piecesTab() {
      const data = await listProductPieces(actor, id, search);
      const f = data.filters;
      const filtered = Boolean(f.q || f.location || f.bin || f.status);
      const pageHref = (page: number) => href({ tab: "pieces", q: f.q, location: f.location, bin: f.bin, status: f.status, page: page > 1 ? String(page) : undefined });
      return (
        <section className="panel" aria-label="Individual pieces">
          <form action={base} className="flex flex-wrap items-end gap-3 border-b border-line p-4">
            <input type="hidden" name="tab" value="pieces" />
            {back && <input type="hidden" name="back" value={back} />}
            <div><label className="label" htmlFor="pieces-q">Barcode</label>
              <input id="pieces-q" name="q" defaultValue={f.q} className="field code min-h-11 w-44 uppercase" placeholder="TB1000-001" /></div>
            <div><label className="label" htmlFor="pieces-location">Location</label>
              <select id="pieces-location" name="location" defaultValue={f.location ?? ""} className="field min-h-11">
                <option value="">All my locations</option>
                {data.options.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select></div>
            <div><label className="label" htmlFor="pieces-bin">Bin</label>
              <select id="pieces-bin" name="bin" defaultValue={f.bin} className="field code min-h-11">
                <option value="">Any bin</option>
                {data.options.bins.map((b) => <option key={b} value={b}>{b}</option>)}
              </select></div>
            <div><label className="label" htmlFor="pieces-status">Status</label>
              <select id="pieces-status" name="status" defaultValue={f.status ?? ""} className="field min-h-11">
                <option value="">Any status</option>
                {ITEM_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
              </select></div>
            <button className="btn btn-ghost min-h-11">Apply</button>
            {filtered && <Link className="min-h-11 py-2.5 text-sm underline" href={href({ tab: "pieces" })}>Clear filters</Link>}
            <p className="ml-auto self-center text-sm text-ink-soft" data-testid="pieces-total">{data.total} {data.total === 1 ? "piece" : "pieces"}</p>
          </form>
          <PieceTable key={JSON.stringify(f)} rows={data.rows} canPrint={canPrint} scopeCodes={data.reprintableCodes}
            scopeTotal={data.reprintableTotal} scopeLabel={filtered ? "matching pieces" : "pieces"} />
          <Pager page={f.page} pages={data.pages} href={pageHref} />
        </section>
      );
    }

    async function movementsTab() {
      const data = await listProductMovements(actor, id, search.page);
      return <MovementsPanel rows={data.rows} pager={<Pager page={data.page} pages={data.pages} href={(page) => href({ tab: "movements", page: page > 1 ? String(page) : undefined })} />} />;
    }
  } catch (err) {
    const msg = err instanceof AppError ? err.message : "Could not load this product";
    return (
      <div className="panel mx-auto mt-16 max-w-md p-8 text-center">
        <p className="display text-2xl">{msg}</p>
        <Link className="mt-3 inline-block text-sm underline" href={backHref}>Back to products</Link>
      </div>
    );
  }
}
