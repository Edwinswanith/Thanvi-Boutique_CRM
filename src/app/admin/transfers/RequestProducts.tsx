"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/http";
import { MAX_TRANSFER_PIECES } from "@/lib/transferKind";
import type { TransferProduct } from "@/server/services/transfers";

export interface RequestLine {
  id: number;
  product: TransferProduct | null;
  qty: string;
  stockFor: string;
}

export const newRequestLine = (id: number): RequestLine => ({ id, product: null, qty: "1", stockFor: "" });

export function requestQuantityError(line: RequestLine, source: string) {
  if (!line.product) return null;
  const qty = Number(line.qty);
  if (!Number.isSafeInteger(qty) || qty < 1) return "Enter a positive whole number.";
  const available = line.product.available;
  if (qty > available) return `Only ${available} ${available === 1 ? "piece is" : "pieces are"} available at ${source}. Reduce the requested quantity to continue.`;
  return null;
}

function ProductDetails({ product, from, to, source, checked = true }: {
  product: TransferProduct; from: string; to: string; source: string; checked?: boolean;
}) {
  const query = new URLSearchParams({ mode: "request", from, to, productId: product.id, size: "thumb" });
  return (
    <div className="flex min-w-0 items-center gap-3">
      {product.photoId && from && to ? (
        // eslint-disable-next-line @next/next/no-img-element -- Request-scoped GridFS thumbnail.
        <img src={`/api/transfers/products/photos/${product.photoId}?${query}`} alt="" width={48} height={60}
          loading="lazy" className="h-[60px] w-12 shrink-0 rounded bg-paper object-cover" />
      ) : <span className="grid h-[60px] w-12 shrink-0 place-items-center rounded border border-line bg-paper text-center text-[11px] text-ink-soft">{!product.photoId && "No photo"}</span>}
      <div className="min-w-0">
        <p className="font-semibold wrap-break-word">{product.name}</p>
        <p className="code text-xs text-ink-soft">SKU {product.sku}</p>
        <p className={`mt-1 text-sm ${!checked ? "text-ink-soft" : product.available ? "font-semibold text-leaf" : "font-semibold text-madder"}`}>
          {!checked ? `Checking stock at ${source}` : product.available
            ? `${product.available} ${product.available === 1 ? "piece" : "pieces"} available at ${source}` : `Out of stock at ${source}`}
        </p>
      </div>
    </div>
  );
}

export function RequestProductPicker({ line, from, to, source, checked, selectedIds, disabled, onSelect }: {
  line: RequestLine; from: string; to: string; source: string; checked: boolean; selectedIds: ReadonlySet<string>;
  disabled: boolean; onSelect: (product: TransferProduct | null) => void;
}) {
  const [q, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<{ query: string; products: TransferProduct[]; error?: string } | null>(null);
  const query = new URLSearchParams({ from, to, q: q.trim() }).toString();
  const selected = Boolean(line.product);

  useEffect(() => {
    if (!open || selected || !from || !to) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const products = await api<TransferProduct[]>("/api/transfers/products?" + query, { signal: controller.signal });
        if (!controller.signal.aborted) setResult({ query, products });
      } catch (error) {
        if (!controller.signal.aborted) setResult({ query, products: [], error: error instanceof Error ? error.message : "Could not load products." });
      }
    }, 180);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [from, to, open, selected, query]);

  if (line.product) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ProductDetails product={line.product} from={from} to={to} source={source} checked={checked} />
        <button type="button" className="min-h-9 text-xs font-semibold underline underline-offset-2" disabled={disabled}
          onClick={() => { onSelect(null); setOpen(true); }}>Change product</button>
      </div>
    );
  }

  const found = result?.query === query ? result : null;
  return (
    <div>
      <label className="label" htmlFor={`transfer-product-${line.id}`}>Search product by SKU or name</label>
      <input id={`transfer-product-${line.id}`} className="field" value={q} maxLength={80} placeholder="Search by name or SKU"
        disabled={disabled || !from || !to} autoComplete="off" onFocus={() => setOpen(true)} onChange={(event) => { setQuery(event.target.value); setOpen(true); }} />
      {open && from && to && (
        <div className="mt-2 max-h-64 overflow-auto rounded-md border border-line bg-card text-sm">
          {found?.products.map((choice) => (
            <button key={choice.id} type="button" className="block w-full border-b border-line px-3 py-2 text-left last:border-b-0 enabled:hover:bg-gold-wash/40"
              disabled={disabled || !choice.available || selectedIds.has(choice.id)}
              onClick={() => { onSelect(choice); setOpen(false); }}>
              <ProductDetails product={choice} from={from} to={to} source={source} />
              {selectedIds.has(choice.id) && <span className="ml-[60px] text-xs text-ink-soft">Already in this request</span>}
            </button>
          ))}
          {!found?.products.length && <p role="status" className="px-3 py-2 text-ink-soft">{found?.error ?? (found ? "No matching products." : "Finding products…")}</p>}
        </div>
      )}
    </div>
  );
}

export function RequestQuantity({ line, checked, disabled, error, onChange }: {
  line: RequestLine; checked: boolean; disabled: boolean; error: string | null; onChange: (qty: string) => void;
}) {
  const max = Math.min(line.product?.available ?? 0, MAX_TRANSFER_PIECES);
  const quantity = Number(line.qty);
  const quantityId = `transfer-qty-${line.id}`;
  const locked = disabled || !checked || !line.product;
  const adjustLabel = line.product?.sku ?? "this product";
  return (
    <div>
      <label className="label" htmlFor={quantityId}>Quantity</label>
      <div className="flex items-center gap-1.5">
        <button type="button" className="btn btn-ghost min-h-11 shrink-0 px-3" aria-label={`Decrease quantity for ${adjustLabel}`}
          disabled={locked || quantity <= 1} onClick={() => onChange(String(Math.ceil(quantity) - 1))}>−</button>
        <input id={quantityId} className="field code min-h-11 min-w-0 px-2 text-center [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
          type="number" min={1} max={max || undefined} step={1} value={line.qty}
          disabled={locked} aria-invalid={Boolean(error)} aria-describedby={`${quantityId}-limit${error ? ` ${quantityId}-error` : ""}`}
          onChange={(event) => onChange(event.target.value)} />
        <button type="button" className="btn btn-ghost min-h-11 shrink-0 px-3" aria-label={`Increase quantity for ${adjustLabel}`}
          disabled={locked || !Number.isSafeInteger(quantity) || quantity < 1 || quantity >= max}
          onClick={() => onChange(String(quantity + 1))}>+</button>
      </div>
      <p id={`${quantityId}-limit`} className="mt-1 text-xs text-ink-soft">
        {!line.product ? "Select a product" : !checked ? "Checking maximum quantity" : max ? `Request ${max === 1 ? "1 piece" : `1 to ${max} pieces`}` : "Maximum requestable quantity is 0"}
      </p>
    </div>
  );
}
