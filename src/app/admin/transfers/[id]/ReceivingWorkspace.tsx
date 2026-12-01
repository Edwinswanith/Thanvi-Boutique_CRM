"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { ScanInput } from "@/components/admin/ScanInput";
import { Notice } from "@/components/admin/ui";
import { useBarcodeScanner } from "@/components/admin/useBarcodeScanner";
import { api } from "@/lib/http";
import type { ShortageReason } from "@/lib/transferDiscrepancy";
import type { IncomingProduct } from "@/server/services/transferReceiving";
import type { TransferView } from "@/server/services/transfers";
import { ExpectedPieces, type ExpectedPiece } from "./ExpectedPieces";
import { ReportMissingModal } from "./ReportMissingModal";
import { ProductQuantities, TransferProductRow } from "./RequestedProducts";

interface Props {
  transfer: TransferView;
  products: IncomingProduct[];
  bins: { id: string; code: string }[];
  canReceive: boolean;
}

export function ReceivingWorkspace({ transfer, products, bins, canReceive }: Props) {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [draft, setDraft] = useState<string[]>([]);
  const [binId, setBinId] = useState("");
  const [busy, setBusy] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [receiptError, setReceiptError] = useState<string | null>(null);
  const draftRef = useRef<string[]>([]);
  const saving = useRef(false);

  const received = new Set(transfer.items.filter((piece) => piece.received).map((piece) => piece.code));
  const shortages = new Set(transfer.shortCodes);
  const pending = transfer.items.filter((piece) => !piece.received && !shortages.has(piece.code)).map((piece) => piece.code);
  const draftCodes = new Set(draft);
  const verified = new Set(pending.filter((code) => draftCodes.has(code)));
  const missing = pending.filter((code) => !verified.has(code));
  const productByCode = new Map(products.flatMap((product) => product.codes.map((code) => [code, product] as const)));
  const pieces: ExpectedPiece[] = transfer.items.map(({ code }) => ({
    code, name: productByCode.get(code)?.name ?? "Product details unavailable", sku: productByCode.get(code)?.sku ?? "",
    status: received.has(code) ? "received" : shortages.has(code) ? "shortage" : verified.has(code) ? "verified" : "awaiting",
  }));
  const savingOrRefreshing = busy || refreshing;
  const entryDisabled = savingOrRefreshing || reportOpen;

  function setVerified(codes: string[]) {
    draftRef.current = codes;
    setDraft(codes);
  }

  const scanner = useBarcodeScanner({
    disabled: !canReceive || entryDisabled,
    duplicateMessage: (code) => draftRef.current.includes(code) ? `${code} is already verified for this receipt.` : undefined,
    async onScan({ code, signal }) {
      setReceiptError(null);
      const piece = await api<{ code: string }>(`/api/transfers/${transfer.id}/verify-receipt`, { method: "POST", body: { code }, signal });
      setVerified([...draftRef.current, piece.code]);
      return { message: `${piece.code} verified for receipt.` };
    },
  });
  const disabled = savingOrRefreshing || scanner.pending > 0;

  async function saveReceipt(final: boolean, report?: { reason: ShortageReason; note: string }) {
    if (!canReceive || saving.current || refreshing || scanner.hasPending() || (final ? !missing.length : !verified.size)) return;
    saving.current = true;
    setBusy(true);
    setReceiptError(null);
    try {
      await api(`/api/transfers/${transfer.id}/receive`, {
        method: "POST",
        body: { codes: [...verified], binId: binId || null, ...(final ? { final: true, missingCodes: missing, ...report } : {}) },
      });
      setVerified([]);
      scanner.reset();
      setReportOpen(false);
      startRefresh(() => router.refresh());
    } catch (error) {
      setReceiptError(error instanceof Error ? error.message : "Could not confirm this receipt.");
      startRefresh(() => router.refresh());
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      <section className="panel p-4 sm:p-5" aria-labelledby="incoming-products-title">
        <h2 className="display mb-3 text-xl" id="incoming-products-title">Incoming products</h2>
        <ul className="divide-y divide-line">
          {products.map((product) => {
            const confirmed = product.codes.filter((code) => received.has(code)).length;
            const short = product.codes.filter((code) => shortages.has(code)).length;
            return (
              <TransferProductRow key={product.id} transferId={transfer.id} product={product}>
                <ProductQuantities metrics={[
                  ["Dispatched", product.codes.length], ["Verified in this batch", product.codes.filter((code) => verified.has(code)).length],
                  ["Received", confirmed], ["Pending receipt", product.codes.length - confirmed - short],
                ]} />
              </TransferProductRow>
            );
          })}
        </ul>
      </section>
      <ExpectedPieces pieces={pieces} selected={scanner.suggestion}
        disabled={entryDisabled || disabled} onPick={canReceive ? scanner.suggest : undefined} />
      {canReceive && (
        <section className="panel scroll-mt-5 space-y-4 p-4 sm:p-5" id="verify-barcodes" aria-labelledby="verify-arrivals-title">
          <div>
            <label className="block text-sm font-semibold" htmlFor="receipt-bin">Store received pieces in</label>
            <select className="field mt-1 min-h-11 max-w-sm" id="receipt-bin" value={binId} disabled={entryDisabled} onChange={(event) => setBinId(event.target.value)}>
              <option value="">Not shelved yet</option>
              {bins.map((bin) => <option key={bin.id} value={bin.id}>{bin.code}</option>)}
            </select>
          </div>
          <div className="space-y-2 border-t border-line pt-4">
            <h2 className="display text-xl" id="verify-arrivals-title">Verify arrivals</h2>
            <p className="text-sm text-ink-soft">Incoming: scan each piece that has arrived at {transfer.to.name} from {transfer.from.name}.</p>
            <ScanInput scanner={scanner} inputLabel="Receipt barcode" inputId="transfer-barcode" placeholder="Receipt barcode" large />
          </div>
          {verified.size > 0 && (
            <ul aria-label="Verified arrivals" className="divide-y divide-line rounded-md border border-line">
              {[...verified].map((code) => (
                <li key={code} className="flex flex-wrap items-center justify-between gap-2 px-3 py-1">
                  <span className="code text-sm font-semibold break-all">{code}</span>
                  <button type="button" className="min-h-11 px-2 text-sm font-semibold text-ink-soft hover:underline" aria-label={`Remove ${code}`}
                    disabled={disabled || reportOpen} onClick={() => setVerified(draftRef.current.filter((entry) => entry !== code))}>Remove</button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      <section className="panel p-4 sm:p-5" aria-labelledby="receiving-progress-title">
        <h2 className="display text-xl" id="receiving-progress-title">Receiving progress</h2>
        <div className="mt-3 space-y-4 text-sm" aria-live="polite" aria-atomic="true">
          <div>
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <p className="font-semibold">{received.size} of {transfer.items.length} {transfer.items.length === 1 ? "piece" : "pieces"} received</p>
              <p className="text-ink-soft">{Math.round((received.size / Math.max(1, transfer.items.length)) * 100)}%</p>
            </div>
            <progress aria-label="Overall receiving progress"
              className="mt-1 block h-2 w-full appearance-none overflow-hidden rounded-full bg-line [&::-webkit-progress-bar]:bg-line [&::-webkit-progress-value]:bg-leaf [&::-moz-progress-bar]:bg-leaf"
              value={received.size} max={Math.max(1, transfer.items.length)} />
            <p className="mt-1 text-ink-soft">
              {transfer.status === "in_transit" ? `${pending.length} ${pending.length === 1 ? "piece" : "pieces"} awaiting receipt` : "Receiving closed"}
              {shortages.size > 0 && <span className="text-madder"> · {shortages.size} reported missing</span>}
            </p>
          </div>
          {canReceive && (
            <div className="border-t border-line pt-3">
              <p className="label mb-0.5">Current batch</p>
              <p className="font-semibold">{verified.size} of {pending.length} pending {pending.length === 1 ? "piece" : "pieces"} verified</p>
            </div>
          )}
        </div>
        {canReceive && (
          <div className="mt-4 space-y-3 border-t border-line pt-4">
            <p className="text-sm text-ink-soft">Confirm the pieces that have arrived. Any others stay pending for a later delivery.</p>
            {receiptError && !reportOpen && <Notice kind="err">{receiptError}</Notice>}
            <div className="flex flex-wrap gap-3">
              <button type="button" className="btn btn-gold min-h-11 grow sm:grow-0" disabled={disabled || !verified.size || reportOpen}
                onClick={() => void saveReceipt(false)}>Confirm receipt ({verified.size})</button>
              <button type="button" className="btn btn-ghost min-h-11 grow sm:grow-0" disabled={disabled || !missing.length || reportOpen}
                onClick={() => { setReceiptError(null); setReportOpen(true); }}>Report missing pieces</button>
            </div>
          </div>
        )}
      </section>
      {canReceive && reportOpen && (
        <ReportMissingModal transferId={transfer.id} reference={transfer.ref} from={transfer.from.name} to={transfer.to.name}
          expected={transfer.items.length} received={received.size} verified={verified.size}
          missing={missing.map((code) => ({
            code, name: productByCode.get(code)?.name ?? "Product details unavailable",
            sku: productByCode.get(code)?.sku ?? "", photoId: productByCode.get(code)?.photoId ?? null,
          }))}
          busy={savingOrRefreshing} error={receiptError}
          onKeepOpen={() => { if (!savingOrRefreshing) { setReceiptError(null); setReportOpen(false); } }}
          onConfirm={(report) => void saveReceipt(true, report)} />
      )}
    </>
  );
}
