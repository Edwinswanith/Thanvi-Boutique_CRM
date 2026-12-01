"use client";

import { useEffect, useId, useState } from "react";
import { Notice } from "@/components/admin/ui";
import { api } from "@/lib/http";
import type { TransferProduct } from "@/server/services/transferProducts";

export interface PlannedProduct {
  product: TransferProduct;
  qty: string;
}

function validQuantity(row: PlannedProduct) {
  const qty = Number(row.qty);
  return Number.isInteger(qty) && qty > 0 && qty <= row.product.available;
}

export function plannedPieceCount(rows: PlannedProduct[]) {
  return rows.reduce((total, row) => {
    const qty = Number(row.qty);
    return total + (Number.isInteger(qty) && qty > 0 ? qty : 0);
  }, 0);
}

export function validProductPlan(rows: PlannedProduct[]) {
  return rows.length > 0 && rows.length <= 100 && plannedPieceCount(rows) <= 500 && rows.every(validQuantity);
}

export function planLines(rows: PlannedProduct[]) {
  return rows.map(({ product, qty }) => ({ productId: product.id, sku: product.sku, qty: Number(qty) }));
}

function ProductPhoto({ product, from }: { product: TransferProduct; from: string }) {
  if (!product.photoId) return null;
  const query = new URLSearchParams({ from, productId: product.id });
  return (
    // eslint-disable-next-line @next/next/no-img-element -- Authenticated GridFS thumbnail scoped to the sending location.
    <img className="h-12 w-10 shrink-0 rounded object-cover" src={`/api/transfers/products/photos/${product.photoId}?${query}`}
      alt="" width={40} height={48} loading="lazy" />
  );
}

export function ProductsToSend({ from, rows, onChange, disabled }: {
  from: string;
  rows: PlannedProduct[];
  onChange: (rows: PlannedProduct[]) => void;
  disabled: boolean;
}) {
  const id = useId();
  const [q, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<{ query: string; products: TransferProduct[]; error?: string } | null>(null);
  const query = new URLSearchParams({ mode: "direct", from, q: q.trim() }).toString();
  const total = plannedPieceCount(rows);
  const existing = new Map(rows.map((row) => [row.product.id, row]));

  useEffect(() => {
    if (!open || !from) return;
    let current = true;
    const timer = window.setTimeout(async () => {
      try {
        const products = await api<TransferProduct[]>("/api/transfers/products?" + query);
        if (current) setResult({ query, products });
      } catch (error) {
        if (current) setResult({ query, products: [], error: error instanceof Error ? error.message : "Could not load available products." });
      }
    }, 180);
    return () => { current = false; window.clearTimeout(timer); };
  }, [from, open, query]);

  const found = result?.query === query ? result : null;

  function addProduct(product: TransferProduct) {
    const prior = existing.get(product.id);
    if (!prior) {
      onChange([...rows, { product, qty: "1" }]);
      return;
    }
    const qty = Number(prior.qty);
    const next = Number.isInteger(qty) && qty > 0 ? qty + 1 : 1;
    onChange(rows.map((row) => row === prior ? { product, qty: String(Math.min(next, product.available)) } : row));
  }

  return (
    <section className="space-y-3" aria-labelledby={`${id}-title`}>
      <h2 className="display text-lg" id={`${id}-title`}>Products to send</h2>
      <div>
        <label className="block text-sm font-semibold" htmlFor={`${id}-search`}>Search available products</label>
        <input id={`${id}-search`} className="field mt-1 min-h-11" type="search" value={q} maxLength={80} autoComplete="off"
          placeholder="Name, SKU, category or barcode" disabled={disabled || !from}
          onFocus={() => setOpen(true)} onClick={() => setOpen(true)}
          onChange={(event) => { setQuery(event.target.value); setOpen(true); }}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || !open) return;
            event.preventDefault();
            event.stopPropagation();
            setOpen(false);
          }} />
        {open && (
          <div className="mt-2 max-h-56 overflow-y-auto rounded-md border border-line bg-paper">
            {found?.error && <div className="p-2"><Notice kind="err">{found.error}</Notice></div>}
            {!found && <p className="p-3 text-sm text-ink-soft" role="status">Finding available products…</p>}
            {found && !found.error && !found.products.length && <p className="p-3 text-sm text-ink-soft" role="status">No available products match this search.</p>}
            {Boolean(found?.products.length) && (
              <ul className="divide-y divide-line" aria-label="Available products">
                {found?.products.map((product) => {
                  const prior = existing.get(product.id);
                  const atLimit = prior ? Number(prior.qty) >= product.available : rows.length >= 100;
                  return (
                    <li key={product.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3 py-2">
                      <div className="flex min-w-36 flex-1 items-center gap-2">
                        <ProductPhoto product={product} from={from} />
                        <div className="min-w-0">
                          <p className="text-sm font-semibold break-words">{product.name}</p>
                          <p className="text-xs text-ink-soft"><span className="code">{product.sku}</span> · {product.category} · {product.available} available</p>
                        </div>
                      </div>
                      <button type="button" className="btn btn-ghost min-h-11" disabled={disabled || total >= 500 || atLimit}
                        aria-label={`${prior ? "Add another" : "Add"} ${product.name} (${product.sku})`}
                        onClick={() => addProduct(product)}>{prior ? "Add one more" : "Add"}</button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </div>
      {rows.length > 0 && (
        <ul aria-label="Selected products" className="divide-y divide-line rounded-md border border-line">
          {rows.map((row) => {
            const { product } = row;
            const inputId = `${id}-${product.id}`;
            return (
              <li key={product.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3 py-3">
                <div className="flex min-w-36 flex-1 items-center gap-2">
                  <ProductPhoto product={product} from={from} />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold break-words">{product.name}</p>
                    <p className="text-xs text-ink-soft"><span className="code">{product.sku}</span> · {product.available} available</p>
                  </div>
                </div>
                <div className="flex flex-wrap items-end gap-2">
                  <div className="w-24">
                    <label htmlFor={inputId} className="text-xs font-semibold">Quantity</label>
                    <input id={inputId} type="number" min={1} max={Math.min(product.available, 500)} step={1} inputMode="numeric"
                      className="field code mt-1 min-h-11" aria-label={`Quantity for ${product.sku}`} aria-invalid={!validQuantity(row)}
                      aria-describedby={validQuantity(row) ? undefined : `${inputId}-error`} disabled={disabled} value={row.qty}
                      onChange={(event) => onChange(rows.map((entry) => entry === row ? { ...entry, qty: event.target.value } : entry))} />
                  </div>
                  <button type="button" className="min-h-11 px-2 text-sm font-semibold text-madder hover:underline" aria-label={`Remove ${product.sku}`}
                    disabled={disabled} onClick={() => onChange(rows.filter((entry) => entry !== row))}>Remove</button>
                </div>
                {!validQuantity(row) && <p id={`${inputId}-error`} className="w-full text-xs text-madder">
                  {product.available > 0 ? `Enter a whole quantity from 1 to ${product.available}.` : "This product has no available pieces at the source."}
                </p>}
              </li>
            );
          })}
        </ul>
      )}
      {total > 500 && <Notice kind="err">A transfer can contain up to 500 pieces.</Notice>}
    </section>
  );
}
