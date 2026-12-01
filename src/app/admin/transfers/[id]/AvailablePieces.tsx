"use client";

import { useEffect, useState } from "react";
import { Notice, StatusBadge } from "@/components/admin/ui";
import { api } from "@/lib/http";
import type { DispatchPiecePage } from "@/server/services/transferPicking";
import type { RequestedProduct } from "@/server/services/transfers";

interface Props {
  transferId: string;
  source: string;
  products: RequestedProduct[];
  planned: boolean;
  reserved?: boolean;
  /** Direct transfer without a plan: the list is a catalogue to choose from, not a pick list. */
  scanOnly: boolean;
  /** Pieces already dispatched on this transfer. */
  dispatched: number;
  selected: string | null;
  verified: ReadonlySet<string>;
  disabled: boolean;
  onPick: (code: string) => void;
  onRefresh: () => void;
}

export function AvailablePieces({ transferId, source, products, planned, reserved, scanOnly, dispatched, selected, verified, disabled, onPick, onRefresh }: Props) {
  const [filters, setFilters] = useState({ q: "", storage: "all", productId: "", page: 1 });
  const [reload, setReload] = useState(0);
  const [result, setResult] = useState<{ key: string; data?: DispatchPiecePage; error?: string } | null>(null);
  const { q, storage, productId, page } = filters;
  const query = new URLSearchParams({ q: q.trim(), storage, page: String(page), ...(productId && { productId }) }).toString();
  const key = query + "#" + reload;
  const response = result?.key === key ? result : null;
  const data = response?.data;
  const options = products.filter((product) => product.productId);
  // Eligible = every available piece at the source, so only an unfiltered response counts.
  const [eligible, setEligible] = useState<number | null>(null);
  const unfiltered = !q.trim() && storage === "all" && !productId;

  useEffect(() => {
    let current = true;
    const timer = window.setTimeout(async () => {
      try {
        const data = await api<DispatchPiecePage>(`/api/transfers/${transferId}/pieces?${query}`);
        if (current) {
          setResult({ key, data });
          if (unfiltered) setEligible(data.total);
        }
      } catch (error) {
        if (current) setResult({ key, error: error instanceof Error ? error.message : "Could not load available pieces." });
      }
    }, 180);
    return () => { current = false; window.clearTimeout(timer); };
  }, [transferId, query, key, unfiltered]);

  return (
    <section className="panel overflow-hidden" aria-labelledby="available-pieces-title">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3 sm:px-5">
        <div>
          <h2 className="display text-xl" id="available-pieces-title">{scanOnly ? "Choose products to send" : "Available pieces to pick"}</h2>
          <p className="text-sm text-ink-soft">{scanOnly ? `Available now at ${source} · pick only what you want to send`
            : reserved ? `Reserved for this request at ${source}` : source}</p>
        </div>
        <button type="button" className="btn btn-ghost min-h-11" disabled={disabled || !response} onClick={() => {
          setFilters({ ...filters, page: 1 });
          setReload((value) => value + 1);
          onRefresh();
        }}>Refresh stock</button>
      </header>
      {scanOnly && (
        <dl className="grid grid-cols-3 divide-x divide-line border-b border-line bg-paper text-center" aria-label="Piece counts">
          {([
            ["Eligible available pieces", eligible ?? "—"],
            ["Verified for this transfer", verified.size],
            ["Dispatched", dispatched],
          ] as const).map(([label, value]) => (
            <div key={label} className="flex flex-col-reverse px-2 py-2.5">
              <dt className="text-xs text-ink-soft">{label}</dt>
              <dd className="code text-lg font-semibold">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className="flex flex-wrap gap-3 p-4 sm:px-5">
        <label className="min-w-44 flex-1 text-sm font-semibold">
          Search pieces
          <input type="search" className="field mt-1 min-h-11" maxLength={80} autoComplete="off" value={q}
            placeholder="Product, SKU, barcode or bin" onChange={(event) => setFilters({ ...filters, q: event.target.value, page: 1 })} />
        </label>
        {options.length > 1 && (
          <div className="min-w-40">
            <label className="block text-sm font-semibold" htmlFor="pick-product">{planned ? "Planned product" : "Requested product"}</label>
            <select id="pick-product" className="field mt-1 min-h-11" value={productId}
              onChange={(event) => setFilters({ ...filters, productId: event.target.value, page: 1 })}>
              <option value="">{planned ? "All planned SKUs" : "All requested SKUs"}</option>
              {options.map((product) => <option key={product.productId} value={product.productId!}>{product.sku}</option>)}
            </select>
          </div>
        )}
        <div className="min-w-36">
          <label className="block text-sm font-semibold" htmlFor="pick-storage">Storage</label>
          <select id="pick-storage" className="field mt-1 min-h-11" value={storage} onChange={(event) => setFilters({ ...filters, storage: event.target.value, page: 1 })}>
            <option value="all">All pieces</option>
            <option value="shelved">Assigned to a bin</option>
            <option value="unshelved">No bin assigned</option>
          </select>
        </div>
      </div>
      {response?.error && <div className="px-4 pb-4 sm:px-5"><Notice kind="err">{response.error}</Notice></div>}
      {!response && <p role="status" className="border-t border-line px-4 py-4 text-sm text-ink-soft sm:px-5">Loading available pieces…</p>}
      {data && data.rows.length === 0 && <p className="border-t border-line px-4 py-4 text-sm text-ink-soft sm:px-5">No available pieces match this view.</p>}
      {data && data.rows.length > 0 && (
        <>
          <div aria-hidden className="hidden grid-cols-[minmax(0,1fr)_minmax(0,7.5rem)_minmax(0,9rem)] gap-3 border-y border-line bg-paper px-5 py-2 text-xs font-semibold text-ink-soft sm:grid">
            <span>Barcode and product</span><span>Storage bin</span><span>Pick status</span>
          </div>
          <ul className="divide-y divide-line border-t border-line sm:border-t-0" aria-label="Available pieces">
            {data.rows.map((piece) => {
              const done = verified.has(piece.code);
              const chosen = selected === piece.code;
              return (
                <li key={piece.code} className={"grid gap-3 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,7.5rem)_minmax(0,9rem)] sm:items-center sm:px-5 " + (chosen ? "bg-gold-wash/45" : "")}>
                  <div className="min-w-0">
                    <p className="code text-sm font-semibold break-all">{piece.code}</p>
                    <p className="text-sm break-words">{piece.name}</p>
                    <p className="code text-xs text-ink-soft">SKU {piece.sku}</p>
                  </div>
                  <div className="flex flex-wrap items-baseline gap-x-2 sm:block">
                    <span className="text-xs text-ink-soft sm:sr-only">Storage bin</span>
                    {piece.binCode ? <span className="code rounded bg-gold-wash px-1.5 py-0.5 text-sm font-semibold break-all">{piece.binCode}</span> : <span className="text-sm text-ink-soft">No bin assigned</span>}
                    {piece.zone && <p className="text-xs break-words text-ink-soft sm:mt-1.5">{piece.zone}</p>}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 sm:block">
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <StatusBadge status={piece.status} />
                      <span className={done ? "font-semibold text-leaf" : "text-ink-soft"}>{done ? "Verified for dispatch" : chosen ? "Selected · check the tag" : "Not selected for dispatch"}</span>
                    </div>
                    <button type="button" className="btn btn-ghost min-h-11 sm:mt-2" disabled={disabled || done || chosen}
                      aria-label={`Enter barcode ${piece.code}`} title="Copies this barcode into the barcode field. You still confirm the physical tag."
                      onClick={() => onPick(piece.code)}>Enter barcode</button>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {data && (data.total > 0 || page > 1) && (
        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-2.5 sm:px-5" aria-label="Available piece pages">
          <p className="text-sm text-ink-soft" aria-live="polite">
            {data.rows.length > 0 ? `${(data.page - 1) * data.limit + 1}–${(data.page - 1) * data.limit + data.rows.length} of ${data.total} pieces` : "No pieces on this page"}
          </p>
          {(page > 1 || data.total > data.limit) && (
            <div className="flex gap-2">
              <button type="button" className="btn btn-ghost min-h-11" disabled={page === 1} onClick={() => setFilters({ ...filters, page: page - 1 })}>Previous</button>
              <button type="button" className="btn btn-ghost min-h-11" disabled={page * data.limit >= data.total} onClick={() => setFilters({ ...filters, page: page + 1 })}>Next</button>
            </div>
          )}
        </footer>
      )}
    </section>
  );
}
