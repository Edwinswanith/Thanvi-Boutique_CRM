"use client";

import Link from "next/link";
import { useState } from "react";
import { StatusBadge } from "@/components/admin/ui";
import { reprintBlockReason, STATUS_LABEL } from "@/lib/pieceLabels";
import type { PieceRow } from "@/server/services/productInventory";
import { ReprintDialog } from "./ReprintDialog";

interface Props {
  rows: PieceRow[];
  canPrint: boolean;
  /** Every reprintable piece matching the current filters (all pages), capped at one sheet. */
  scopeCodes: string[];
  scopeTotal: number;
  scopeLabel: string;
}

const labels = (n: number) => `${n} barcode ${n === 1 ? "label" : "labels"}`;

export function PieceTable({ rows, canPrint, scopeCodes, scopeTotal, scopeLabel }: Props) {
  const [selected, setSelected] = useState<string[]>([]);
  const [printing, setPrinting] = useState<string[] | null>(null);
  const eligible = rows.filter((row) => row.reprintable).map((row) => row.code);
  const allOnPage = eligible.length > 0 && eligible.every((code) => selected.includes(code));
  const toggle = (code: string) => setSelected((now) => now.includes(code) ? now.filter((c) => c !== code) : [...now, code]);
  const togglePage = () => setSelected((now) => allOnPage ? now.filter((c) => !eligible.includes(c)) : [...new Set([...now, ...eligible])]);

  return (
    <>
      {canPrint && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3 text-sm" aria-live="polite">
          <p><strong data-testid="selected-count">{selected.length}</strong> selected
            {scopeTotal > 0 && (
              <button type="button" className="ml-3 font-semibold underline underline-offset-4" onClick={() => setSelected(scopeCodes)}>
                Select all {scopeCodes.length} printable {scopeLabel}
              </button>
            )}
            {selected.length > 0 && <button type="button" className="ml-3 text-ink-soft underline underline-offset-4" onClick={() => setSelected([])}>Clear</button>}
          </p>
          <button type="button" className="btn btn-primary min-h-11" disabled={!selected.length} onClick={() => setPrinting(selected)}>
            {selected.length ? `Reprint ${labels(selected.length)}` : "Reprint selected barcode labels"}
          </button>
        </div>
      )}
      {scopeTotal > scopeCodes.length && <p className="px-4 pt-2 text-xs text-ink-soft">Select all covers the first {scopeCodes.length} of {scopeTotal}. Narrow the filters to print the rest.</p>}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line-strong text-left text-[11px] uppercase tracking-wider text-ink-soft">
              {canPrint && (
                <th className="w-10 px-4 py-3">
                  <input type="checkbox" aria-label="Select printable pieces on this page" checked={allOnPage} disabled={!eligible.length} onChange={togglePage} />
                </th>
              )}
              <th className="px-4 py-3 font-semibold">Barcode</th>
              <th className="px-3 py-3 font-semibold">Location</th>
              <th className="px-3 py-3 font-semibold">Bin</th>
              <th className="px-3 py-3 font-semibold">Status</th>
              <th className="px-3 py-3 font-semibold">Receipt</th>
              <th className="px-4 py-3 text-right font-semibold"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.code} className={"border-b border-line/70 last:border-0 " + (selected.includes(row.code) ? "bg-gold-wash/40" : "")} data-testid="piece-row">
                {canPrint && (
                  <td className="px-4 py-2.5">
                    <input type="checkbox" aria-label={`Select ${row.code}`} checked={selected.includes(row.code)} disabled={!row.reprintable}
                      title={row.reprintable ? undefined : reprintBlockReason(row.status)} onChange={() => toggle(row.code)} />
                  </td>
                )}
                <td className="code whitespace-nowrap px-4 py-2.5 font-semibold">{row.code}</td>
                <td className="whitespace-nowrap px-3 py-2.5">{row.location.name}</td>
                <td className="code whitespace-nowrap px-3 py-2.5">{row.bin || <span className="font-sans text-ink-soft">Not shelved</span>}</td>
                <td className="px-3 py-2.5"><StatusBadge status={row.status} label={STATUS_LABEL[row.status]} /></td>
                <td className="code whitespace-nowrap px-3 py-2.5">
                  {row.receiptRef ? <Link className="underline-offset-4 hover:underline" href={`/admin/inventory/receipts/${encodeURIComponent(row.receiptRef)}`}>{row.receiptRef}</Link> : "—"}
                </td>
                <td className="px-4 py-2.5">
                  <div className="flex items-center justify-end gap-3 whitespace-nowrap">
                    {row.reprintable && (
                      <button type="button" className="text-xs font-semibold underline-offset-4 hover:underline" onClick={() => setPrinting([row.code])}
                        aria-label={`Reprint label for ${row.code}`}>Reprint</button>
                    )}
                    <Link className="text-xs font-semibold text-gold underline-offset-4 hover:underline" href={`/admin/inventory/items/${encodeURIComponent(row.code)}`}
                      aria-label={`View history of ${row.code}`}>History ›</Link>
                  </div>
                </td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={canPrint ? 7 : 6} className="px-4 py-8 text-center text-ink-soft">No pieces match these filters.</td></tr>}
          </tbody>
        </table>
      </div>
      {printing && (
        <ReprintDialog request={{ source: printing.length === 1 ? "piece" : "selection", codes: printing }}
          onClose={() => setPrinting(null)} />
      )}
    </>
  );
}
