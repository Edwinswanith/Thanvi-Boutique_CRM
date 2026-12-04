"use client";

import Link from "next/link";
import { forwardRef, useState, type ReactNode } from "react";
import { formatINR } from "@/lib/money";
import { labelBatches } from "@/lib/receiptLabels";
import type { ReceiptSummary } from "@/server/services/receipts";

/** Codes shown before "Show all". */
export const VISIBLE_CODES = 3;

const time = (at: string) => new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true,
}).format(new Date(at));

function Icon({ path, className = "size-4" }: { path: string; className?: string }) {
  return <svg viewBox="0 0 20 20" className={className + " shrink-0"} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path} /></svg>;
}
const CHECK = "M5 10.5l3.2 3.2L15 7";
const COPY = "M7 7V4.5A1.5 1.5 0 018.5 3h7A1.5 1.5 0 0117 4.5v7a1.5 1.5 0 01-1.5 1.5H13M4.5 7h7A1.5 1.5 0 0113 8.5v7a1.5 1.5 0 01-1.5 1.5h-7A1.5 1.5 0 013 15.5v-7A1.5 1.5 0 014.5 7z";
const PRINTER = "M6 7V3h8v4M6 14H4.5A1.5 1.5 0 013 12.5v-4A1.5 1.5 0 014.5 7h11A1.5 1.5 0 0117 8.5v4a1.5 1.5 0 01-1.5 1.5H14M6 11h8v6H6z";
const BOX = "M3 6.5L10 3l7 3.5v7L10 17l-7-3.5zM3 6.5L10 10l7-3.5M10 10v7";
const BARS = "M4 5v10M6.5 5v10M9 5v10M12.5 5v10M15 5v10";

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4 py-1 text-sm">
      <dt className="text-ink-soft">{label}</dt>
      <dd className="text-right font-medium break-words">{value}</dd>
    </div>
  );
}

function CodeRow({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }
  return (
    <li className="flex items-center justify-between gap-2 py-1">
      <span className="code flex items-center gap-2 text-sm"><Icon path={BARS} className="size-4 text-ink-soft" />{code}</span>
      <button type="button" onClick={() => void copy()} className="flex min-h-9 min-w-9 items-center justify-center rounded text-ink-soft hover:bg-gold-wash hover:text-ink"
        aria-label={copied ? `${code} copied` : `Copy ${code}`} title={copied ? "Copied" : "Copy barcode"}>
        {copied ? <Icon path={CHECK} className="size-4 text-leaf" /> : <Icon path={COPY} />}
      </button>
    </li>
  );
}

interface Props {
  receipt: ReceiptSummary;
  stockHref: string;
  /** Just received: offers "Receive another product". */
  onReceiveAnother?: () => void;
  /** A past receipt opened later: neutral heading, and `actions` replace the fresh-receipt print buttons. */
  historical?: boolean;
  actions?: ReactNode;
}

export const ReceiptPanel = forwardRef<HTMLDivElement, Props>(function ReceiptPanel({ receipt, stockHref, onReceiveAnother, historical, actions }, ref) {
  const [expanded, setExpanded] = useState(false);
  const { product, codes } = receipt;
  const shown = expanded ? codes : codes.slice(0, VISIBLE_CODES);
  const details = [product.category, product.fabric, product.color].filter(Boolean).filter((v, i, all) => all.indexOf(v) === i).join(" · ");
  const listId = `receipt-codes-${receipt.receiptRef}`;
  return (
    <div ref={ref} tabIndex={-1} className="panel overflow-hidden outline-none" data-testid="receipt-panel" aria-labelledby="receipt-heading">
      <div className="space-y-4 p-5">
        <div className="flex items-start gap-3" role="status">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-leaf-wash text-leaf">
            <span className="flex size-6 items-center justify-center rounded-full bg-leaf text-paper"><Icon path={CHECK} className="size-4" /></span>
          </span>
          <div>
            <h2 id="receipt-heading" className="font-semibold">{historical ? "Goods receipt" : "Stock received successfully"}</h2>
            <p className="text-sm text-ink-soft">Receipt: <span className="code font-semibold text-ink" data-testid="receipt-ref">{receipt.receiptRef}</span></p>
          </div>
        </div>

        <div className="flex gap-3 border-t border-line pt-4">
          {product.photoId ? (
            // eslint-disable-next-line @next/next/no-img-element -- authenticated GridFS photo
            <img src={`/api/uploads/${product.photoId}`} alt={product.name} className="h-20 w-16 shrink-0 rounded-md object-cover" />
          ) : (
            <div className="flex h-20 w-16 shrink-0 flex-col items-center justify-center rounded-md bg-gold-wash text-gold" role="img" aria-label="No product photo">
              <Icon path={BOX} className="size-6" /><span className="mt-1 text-[10px]">No photo</span>
            </div>
          )}
          <div className="min-w-0">
            <p className="font-semibold leading-snug break-words" data-testid="receipt-product">{product.name}</p>
            <p className="code text-xs font-semibold text-gold">SKU: {product.sku}</p>
            {details && <p className="text-xs text-ink-soft">{details}</p>}
            <p className="mt-1 text-sm"><span className="code font-semibold">{formatINR(product.mrp)}</span> <span className="text-xs text-ink-soft">MRP per piece</span></p>
            <p className="mt-1 text-xs text-ink-soft">{receipt.restock ? "Restocked existing product" : "New product registered"}</p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-md bg-paper px-3 py-2.5">
            <p className="text-xs text-ink-soft">Pieces received</p>
            <p className="code text-2xl font-semibold text-leaf" data-testid="pieces-received">{codes.length}</p>
          </div>
          <div className="rounded-md bg-paper px-3 py-2.5">
            <p className="text-xs text-ink-soft">Barcodes generated</p>
            <p className="code text-2xl font-semibold" data-testid="barcodes-generated">{codes.length}</p>
          </div>
        </div>

        <dl>
          <Fact label="Vendor" value={receipt.vendor.name} />
          {receipt.supplierReference && <Fact label="Supplier reference" value={receipt.supplierReference} />}
          <Fact label="Received at" value={receipt.location.name} />
          <Fact label="Storage bin" value={receipt.binCodes.length ? receipt.binCodes.join(", ") : "Not shelved yet"} />
          <Fact label="Received by" value={receipt.receivedBy} />
          <Fact label="Date and time" value={time(receipt.receivedAt)} />
        </dl>

        <div className="border-t border-line pt-4">
          <div className="flex items-baseline justify-between">
            <h3 className="font-semibold">Generated barcodes</h3>
            <span className="text-xs text-ink-soft">{codes.length} {codes.length === 1 ? "piece" : "pieces"}</span>
          </div>
          <ul id={listId} aria-label="Generated barcodes" className={"mt-2 " + (expanded && codes.length > 12 ? "max-h-72 overflow-y-auto pr-1" : "")}>
            {shown.map((code) => <CodeRow key={code} code={code} />)}
          </ul>
          {codes.length > VISIBLE_CODES && (
            <button type="button" className="mx-auto mt-1 flex min-h-9 items-center gap-1 text-sm font-semibold" aria-expanded={expanded} aria-controls={listId}
              onClick={() => setExpanded((open) => !open)}>
              {expanded ? "Show fewer barcodes" : `Show all ${codes.length} barcodes`}
              <Icon path={expanded ? "M6 12l4-4 4 4" : "M6 8l4 4 4-4"} />
            </button>
          )}
        </div>

        <div className="space-y-2 border-t border-line pt-4">
          {actions ?? labelBatches(codes).map((batch) => (
            <Link key={batch.href} href={batch.href} target="_blank" className="btn btn-primary min-h-11 w-full">
              <Icon path={PRINTER} />{batch.label}
            </Link>
          ))}
          <Link href={stockHref} className="btn min-h-11 w-full border border-gold-bright text-gold hover:bg-gold-wash">
            <Icon path={BOX} />View received stock
          </Link>
          {onReceiveAnother && (
            <button type="button" className="min-h-11 w-full text-sm text-ink-soft underline-offset-4 hover:text-ink hover:underline" onClick={onReceiveAnother}>
              Receive another product
            </button>
          )}
        </div>
      </div>
    </div>
  );
});
