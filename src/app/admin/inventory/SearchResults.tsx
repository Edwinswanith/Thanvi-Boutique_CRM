"use client";

import Link from "next/link";
import { formatINR } from "@/lib/money";
import type { ProductInventory } from "@/server/services/productInventory";

type Counts = ProductInventory["totals"];

const COLUMNS: { key: keyof Counts; label: string }[] = [
  { key: "available", label: "Available" },
  { key: "reserved", label: "On hold" },
  { key: "in_transit", label: "In transit" },
  { key: "sold", label: "Sold" },
];

/** Product-level result for an exact SKU: quantities and where they are, within the actor's locations. */
export function ProductResult({ inventory, href }: { inventory: ProductInventory; href: string }) {
  const { product, totals, locations, scope } = inventory;
  const photo = product.photoIds[0];
  const where = scope.kind === "company" ? "across all locations" : "at your locations";
  return (
    <article aria-label="Product details" className="rounded-lg border border-line bg-paper p-5">
      <div className="grid gap-5 sm:grid-cols-[120px_1fr]">
        <div className="aspect-[3/4] w-full max-w-[160px] overflow-hidden rounded bg-gold-wash">
          {photo ? (
            // eslint-disable-next-line @next/next/no-img-element -- authenticated GridFS photo, not optimisable by next/image
            <img src={`/api/uploads/${photo}?size=thumb`} alt={product.name} loading="lazy" className="h-full w-full object-cover" />
          ) : <div className="zari h-full w-full opacity-30" aria-hidden />}
        </div>
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-ink-soft">Product · all pieces of this SKU</p>
          <p className="code text-sm text-gold">{product.sku}</p>
          <p className="display text-2xl">{product.name}</p>
          <p className="text-sm text-ink-soft">{[product.category, product.color, product.fabric].filter(Boolean).join(" · ")}</p>
          <p className="code mt-1 text-sm">MRP {formatINR(product.mrp)}</p>

          <dl className="mt-4 grid grid-cols-2 gap-px overflow-hidden rounded-md border border-line bg-line sm:grid-cols-4">
            {COLUMNS.map(({ key, label }) => (
              <div key={key} className="bg-card px-4 py-3">
                <dd className="display text-2xl font-light">{totals[key]}</dd>
                <dt className="text-[11px] uppercase tracking-[0.12em] text-ink-soft">{label}</dt>
              </div>
            ))}
          </dl>
          {totals.available === 0 && (
            <p className="mt-2 text-sm text-ink-soft">This product exists, but no pieces are available {where} right now.</p>
          )}

          <div className="mt-4 flex flex-wrap gap-2">
            <Link href={href} className="btn btn-primary min-h-10">View product details</Link>
            <Link href={`${href}?tab=pieces`} className="btn btn-ghost min-h-10">See individual pieces</Link>
          </div>
        </div>
      </div>

      {locations.length > 0 && (
        <div className="mt-5 overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="pb-2 text-left text-xs text-ink-soft">Stock {where}</caption>
            <thead>
              <tr className="border-b border-line-strong text-left text-[11px] uppercase tracking-wider text-ink-soft">
                <th className="py-2 pr-3 font-semibold">Location</th>
                {COLUMNS.map(({ key, label }) => <th key={key} className="px-3 py-2 text-right font-semibold">{label}</th>)}
              </tr>
            </thead>
            <tbody>
              {locations.map((loc) => (
                <tr key={loc.id} className="border-b border-line/70 last:border-0">
                  <td className="py-2 pr-3"><span className="code mr-2 rounded bg-ink px-1.5 py-0.5 text-[11px] text-paper">{loc.code}</span>{loc.name}</td>
                  {COLUMNS.map(({ key }) => <td key={key} className="code px-3 py-2 text-right">{loc.counts[key] || "·"}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </article>
  );
}
