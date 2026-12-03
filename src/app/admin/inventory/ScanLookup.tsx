"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { Notice } from "@/components/admin/ui";
import { isScanTerminator } from "@/lib/barcodeScan";
import { api } from "@/lib/http";
import { formatINR } from "@/lib/money";
import type { InventorySearchResult, ProductMatch } from "@/server/services/inventorySearch";
import type { ItemView } from "@/server/services/items";
import { ProductResult } from "./SearchResults";

const NOT_FOUND = "No matching product or piece found. Check the barcode, SKU or product name and try again.";
const productHref = (id: string) => `/admin/inventory/products/${id}`;

/**
 * Unified Stock search. A HID scanner types the code and sends Enter, exactly like
 * a person typing, so both paths run the same read-only search. The query lives in
 * the URL (?q=) so Back from a product or piece page returns to the same results.
 */
export function ScanLookup({ initialQuery = "" }: { initialQuery?: string }) {
  const helpId = useId();
  const input = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);
  const [filled, setFilled] = useState(Boolean(initialQuery));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<InventorySearchResult | null>(null);
  const [hydrated, setHydrated] = useState(false);

  async function search(raw: string, page = 1) {
    const q = raw.replace(/\s+/g, " ").trim();
    if (!q) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setError(null);
    try {
      const data = await api<InventorySearchResult>(`/api/inventory/search?q=${encodeURIComponent(q)}&page=${page}`, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setResult(data);
      remember(q);
      // Ready for the next scan: the next characters typed or scanned replace this query.
      input.current?.select();
    } catch (e) {
      if (controller.signal.aborted) return;
      setResult(null);
      setError(e instanceof Error ? e.message : "Search failed. Try again.");
    } finally {
      if (request.current === controller) setPending(false);
    }
  }

  useEffect(() => {
    setHydrated(true);
    if (initialQuery) void search(initialQuery);
    return () => request.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once for the URL query
  }, []);

  return (
    <div className="space-y-4">
      <form method="post" role="search" className="flex flex-wrap items-stretch gap-2"
        onSubmit={(event) => { event.preventDefault(); void search(input.current?.value ?? ""); }}>
        <label className="sr-only" htmlFor="stock-search">Barcode, SKU or product name</label>
        <div className="relative min-w-0 flex-1 basis-64">
          <ScanIcon />
          <input ref={input} id="stock-search" name="q" aria-describedby={helpId} defaultValue={initialQuery}
            className="field min-h-11 w-full pl-10" placeholder="Scan barcode or enter product name or SKU"
            autoFocus autoComplete="off" spellCheck={false} enterKeyHint="search"
            onChange={(event) => setFilled(Boolean(event.target.value.trim()))}
            onKeyDown={(event) => {
              if (!isScanTerminator(event.key) || event.nativeEvent.isComposing) return;
              event.preventDefault();
              if (!event.repeat) void search(event.currentTarget.value);
            }} />
        </div>
        <button type="submit" className="btn btn-primary min-h-11 px-6" disabled={!hydrated || !filled}>Search</button>
      </form>
      <p id={helpId} className="text-sm text-ink-soft">Scan a physical barcode, or search using the product name or SKU.</p>

      <div aria-live="polite" className="space-y-4">
        {pending && <p role="status" className="text-sm text-ink-soft">Searching…</p>}
        {error && <Notice kind="err">{error}</Notice>}
        {result && <Results result={result} onPage={(page) => search(result.query, page)} />}
      </div>
    </div>
  );
}

function remember(q: string) {
  const url = new URL(window.location.href);
  url.searchParams.set("q", q);
  window.history.replaceState(window.history.state, "", url);
}

function Results({ result, onPage }: { result: InventorySearchResult; onPage: (page: number) => void }) {
  const { piece, product, matches, pieceOutsideScope } = result;
  const found = Boolean(piece || product || matches.total);
  return (
    <>
      {piece && (
        <section aria-label="Individual piece" className="space-y-2">
          <Notice kind="ok"><span aria-hidden="true">✓ </span>Individual piece found.</Notice>
          <ItemCard item={piece} productHref={result.canViewProducts ? productHref(piece.productId) : null} />
        </section>
      )}
      {pieceOutsideScope && !found && <Notice kind="warn">This piece is not at your locations. Ask a manager who covers its location.</Notice>}
      {product && (
        <section aria-label="Product" className="space-y-2">
          <Notice kind="ok"><span aria-hidden="true">✓ </span>Product found. View its available pieces and inventory details.</Notice>
          <ProductResult inventory={product} href={productHref(product.product.id)} />
        </section>
      )}
      {matches.total > 0 && <MatchList result={result} onPage={onPage} />}
      {!found && !pieceOutsideScope && <Notice kind="err">{NOT_FOUND}</Notice>}
    </>
  );
}

function MatchList({ result, onPage }: { result: InventorySearchResult; onPage: (page: number) => void }) {
  const { rows, total, page, pages } = result.matches;
  const others = Boolean(result.piece || result.product);
  return (
    <section aria-label="Matching products" className="rounded-lg border border-line bg-card">
      <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line px-4 py-3">
        <h2 className="font-semibold">{others ? "Other matching products" : "Matching products"}</h2>
        <p className="text-xs text-ink-soft">{total} {total === 1 ? "product" : "products"} · available pieces at your locations</p>
      </header>
      <ul className="divide-y divide-line/70">
        {rows.map((row) => <MatchRow key={row.id} row={row} />)}
      </ul>
      {pages > 1 && (
        <nav aria-label="Product results pages" className="flex items-center justify-between gap-2 border-t border-line px-4 py-2 text-sm">
          <button type="button" className="btn btn-ghost min-h-9" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</button>
          <span className="text-ink-soft">Page {page} of {pages}</span>
          <button type="button" className="btn btn-ghost min-h-9" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</button>
        </nav>
      )}
    </section>
  );
}

function MatchRow({ row }: { row: ProductMatch }) {
  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <Thumb photoId={row.photoId} className="h-14 w-11" />
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold">{row.name}</p>
        <p className="truncate text-xs text-ink-soft">
          <span className="code text-gold">{row.sku}</span> · {[row.category, row.color, row.fabric].filter(Boolean).join(" · ")}
        </p>
      </div>
      <dl className="hidden shrink-0 grid-cols-2 gap-x-5 text-right text-sm sm:grid">
        <div><dt className="text-[11px] text-ink-soft">Available</dt><dd className="code">{row.available}</dd></div>
        <div><dt className="text-[11px] text-ink-soft">MRP</dt><dd className="code">{formatINR(row.mrp)}</dd></div>
      </dl>
      <Link href={productHref(row.id)} className="btn btn-ghost min-h-9 shrink-0" aria-label={`View details of ${row.name}`}>
        View details
      </Link>
    </li>
  );
}

export function Thumb({ photoId, className }: { photoId: string | null; className: string }) {
  return (
    <div className={`${className} shrink-0 overflow-hidden rounded bg-gold-wash`}>
      {/* eslint-disable-next-line @next/next/no-img-element -- authenticated GridFS photo, not optimisable by next/image */}
      {photoId ? <img src={`/api/uploads/${photoId}`} alt="" className="h-full w-full object-cover" /> : <div className="zari h-full w-full opacity-30" aria-hidden />}
    </div>
  );
}

function ScanIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-gold" fill="none" stroke="currentColor" strokeWidth="1.6">
      <path d="M4 7V5a1 1 0 0 1 1-1h2M17 4h2a1 1 0 0 1 1 1v2M20 17v2a1 1 0 0 1-1 1h-2M7 20H5a1 1 0 0 1-1-1v-2M8 8v8M11 8v8M14 8v8M17 8v8" strokeLinecap="round" />
    </svg>
  );
}

/** One physical piece and exactly where it is. Vendor is null when the role may not see vendors. */
export function ItemCard({ item, productHref: parentHref = null, showHistory = true }: { item: ItemView; productHref?: string | null; showHistory?: boolean }) {
  return (
    <article aria-label="Piece details" className="grid gap-5 rounded-lg border border-line bg-paper p-5 sm:grid-cols-[120px_1fr_auto]">
      <div className="aspect-[3/4] w-full overflow-hidden rounded bg-gold-wash">
        {item.photoIds[0] ? (
          // eslint-disable-next-line @next/next/no-img-element -- authenticated GridFS photo, not optimisable by next/image
          <img src={`/api/uploads/${item.photoIds[0]}`} alt={item.name} className="h-full w-full object-cover" />
        ) : (
          <div className="zari h-full w-full opacity-30" aria-hidden />
        )}
      </div>
      <div>
        <p className="code text-sm text-gold">{item.code}</p>
        <p className="display text-2xl">{item.name}</p>
        <p className="text-sm text-ink-soft">{[item.category, item.color, item.fabric].filter(Boolean).join(" · ")}</p>
        <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-3">
          <div><dt className="text-xs text-ink-soft">Product SKU</dt><dd className="code">{item.sku}</dd></div>
          <div><dt className="text-xs text-ink-soft">MRP</dt><dd className="code">{formatINR(item.mrp)}</dd></div>
          {item.costPrice !== null && <div><dt className="text-xs text-ink-soft">Cost</dt><dd className="code">{formatINR(item.costPrice)}</dd></div>}
          {item.vendor && <div><dt className="text-xs text-ink-soft">Vendor</dt><dd>{item.vendor.name} <span className="code text-xs">{item.vendor.code}</span></dd></div>}
          <div><dt className="text-xs text-ink-soft">HSN</dt><dd className="code">{item.hsn}</dd></div>
          <div><dt className="text-xs text-ink-soft">Goods receipt</dt><dd className="code text-xs">{item.receiptRef || "—"}</dd></div>
        </dl>
        {(showHistory || parentHref) && (
          <div className="mt-4 flex flex-wrap gap-2">
            {showHistory && <Link href={`/admin/inventory/items/${encodeURIComponent(item.code)}`} className="btn btn-primary min-h-10">View piece history</Link>}
            {parentHref && <Link href={parentHref} className="btn btn-ghost min-h-10">View product details</Link>}
          </div>
        )}
      </div>
      <div className="flex min-w-[180px] flex-col items-start gap-2 rounded-md bg-ink p-4 text-paper sm:items-end sm:text-right">
        <span className="rounded bg-paper px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-ink">{item.status.replace("_", " ")}</span>
        <p className="text-[10px] uppercase tracking-[0.2em] text-paper/50">{item.status === "sold" ? "Sold at" : item.status === "in_transit" ? "Heading to" : "Location"}</p>
        <p className="display text-xl leading-tight">{item.location.name}</p>
        <p className="text-[10px] uppercase tracking-[0.2em] text-paper/50">Bin</p>
        <p className="code text-lg text-gold-bright">{item.bin ? item.bin.code : item.status === "sold" ? "With customer" : item.status === "in_transit" ? "On the way" : "Not shelved"}</p>
      </div>
    </article>
  );
}
