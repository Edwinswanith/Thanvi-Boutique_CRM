"use client";

import { useState } from "react";

const statuses = {
  awaiting: { label: "Awaiting receipt", style: "bg-paper text-ink-soft" },
  verified: { label: "Verified · awaiting confirmation", style: "bg-gold-wash text-ink" },
  received: { label: "Received", style: "bg-leaf-wash text-leaf" },
  shortage: { label: "Shortage reported", style: "bg-madder-wash text-madder" },
};

export interface ExpectedPiece {
  code: string;
  name: string;
  sku: string;
  status: keyof typeof statuses;
}

const PAGE_SIZE = 8;

export function ExpectedPieces({ pieces, selected, disabled, onPick }: {
  pieces: ExpectedPiece[];
  selected: string | null;
  disabled: boolean;
  onPick?: (code: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const term = search.trim().toLowerCase();
  const filtered = pieces.filter((piece) => (!status || piece.status === status)
    && [piece.code, piece.sku, piece.name].some((value) => value.toLowerCase().includes(term)));
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  const start = (current - 1) * PAGE_SIZE;
  const rows = filtered.slice(start, start + PAGE_SIZE);

  return (
    <section className="panel overflow-hidden" aria-labelledby="expected-pieces-title">
      <header className="border-b border-line px-4 py-3 sm:px-5">
        <h2 className="display text-xl" id="expected-pieces-title">Expected pieces</h2>
      </header>
      <div className="flex flex-wrap gap-3 p-4 sm:px-5">
        <div className="min-w-44 flex-1">
          <label className="block text-sm font-semibold" htmlFor="expected-piece-search">Search expected pieces</label>
          <input id="expected-piece-search" type="search" className="field mt-1 min-h-11" placeholder="Barcode, product or SKU" value={search}
            onChange={(event) => { setSearch(event.target.value); setPage(1); }} />
        </div>
        <div className="min-w-40">
          <label className="block text-sm font-semibold" htmlFor="expected-piece-status">Receipt status</label>
          <select id="expected-piece-status" className="field mt-1 min-h-11" value={status}
            onChange={(event) => { setStatus(event.target.value); setPage(1); }}>
            <option value="">All statuses</option>
            {Object.entries(statuses).map(([value, state]) => <option key={value} value={value}>{state.label}</option>)}
          </select>
        </div>
      </div>
      {rows.length ? (
        <ul aria-label="Expected barcodes" className="divide-y divide-line border-t border-line">
          {rows.map((piece) => (
            <li key={piece.code} className={"flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 sm:px-5 " + (selected === piece.code ? "bg-gold-wash/45" : "")}>
              <div className="min-w-40 flex-1">
                <p className="code text-sm font-semibold break-all">{piece.code}</p>
                <p className="text-sm break-words">{piece.name}</p>
                {piece.sku && <p className="code text-xs text-ink-soft">SKU {piece.sku}</p>}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className={`rounded px-2 py-1 text-xs font-semibold ${statuses[piece.status].style}`}>{statuses[piece.status].label}</span>
                {onPick && piece.status === "awaiting" && (
                  <button type="button" className="btn btn-ghost min-h-11" disabled={disabled || selected === piece.code}
                    aria-label={`Enter barcode ${piece.code}`} onClick={() => onPick(piece.code)}>{selected === piece.code ? "Selected" : "Enter barcode"}</button>
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : <p className="border-t border-line p-4 text-sm text-ink-soft sm:px-5">No expected pieces match this view.</p>}
      {pages > 1 && (
        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-2.5 sm:px-5">
          <p className="text-sm text-ink-soft" aria-live="polite">{start + 1}–{start + rows.length} of {filtered.length} pieces</p>
          <div className="flex gap-2">
            <button type="button" className="btn btn-ghost min-h-11" disabled={current === 1} onClick={() => setPage(current - 1)}>Previous</button>
            <button type="button" className="btn btn-ghost min-h-11" disabled={current === pages} onClick={() => setPage(current + 1)}>Next</button>
          </div>
        </footer>
      )}
    </section>
  );
}
