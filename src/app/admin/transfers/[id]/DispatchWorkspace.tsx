"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Modal } from "@/components/admin/Modal";
import { ScanInput } from "@/components/admin/ScanInput";
import { Notice } from "@/components/admin/ui";
import { useBarcodeScanner } from "@/components/admin/useBarcodeScanner";
import { api } from "@/lib/http";
import { TRANSFER_KIND_LABEL, transferKind } from "@/lib/transferKind";
import type { RequestedProduct, TransferView, ValidatedDispatchPiece } from "@/server/services/transfers";
import { AvailablePieces } from "./AvailablePieces";
import { RequestedProducts } from "./RequestedProducts";
import { TransferPlanEditor } from "./TransferPlanEditor";

type VerifiedPiece = ValidatedDispatchPiece & { manual: boolean };
type VerifiedDesign = { name: string; sku: string; codes: string[] };

const pieceCount = (count: number) => `${count} ${count === 1 ? "piece" : "pieces"}`;

function DispatchRoute({ from, to }: { from: string; to: string }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1.2fr)] items-center gap-2 sm:gap-3">
      <dl className="h-full rounded-md border border-line bg-paper px-3 py-2.5 sm:px-4">
        <dt className="text-xs font-medium text-ink-soft">Source</dt>
        <dd className="mt-0.5 font-semibold wrap-break-word">{from}</dd>
      </dl>
      <span className="text-gold" aria-hidden>→</span>
      <dl className="h-full rounded-md border border-gold/40 bg-gold-wash px-3 py-2.5 sm:px-4">
        <dt className="text-xs font-medium text-ink-soft">Destination</dt>
        <dd className="mt-0.5 text-lg font-semibold wrap-break-word">{to}</dd>
      </dl>
    </div>
  );
}

export function DispatchWorkspace({ transfer, products, canCancel, canEditPlan }: {
  transfer: TransferView; products: RequestedProduct[]; canCancel: boolean; canEditPlan: boolean;
}) {
  const router = useRouter();
  const [verified, setVerified] = useState<VerifiedPiece[]>([]);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [editingPlan, setEditingPlan] = useState(false);
  const [dispatchError, setDispatchError] = useState<string | null>(null);
  const verifiedRef = useRef<VerifiedPiece[]>([]);
  const acting = useRef(false);

  const designs = new Map<string, VerifiedDesign>();
  for (const { productId, name, sku, code } of verified) {
    const design = designs.get(productId);
    if (design) design.codes.push(code);
    else designs.set(productId, { name, sku, codes: [code] });
  }
  const counts = new Map(Array.from(designs, ([id, design]) => [id, design.codes.length]));
  const planned = transfer.planned;
  const scanOnly = transfer.direct && !planned;
  const blocked = busy || editingPlan || confirming;
  const canSend = verified.length > 0 && (scanOnly || (products.length > 0 && products.every((product) =>
    product.productId && counts.get(product.productId) === product.qty,
  )));

  function updateVerified(pieces: VerifiedPiece[]) {
    verifiedRef.current = pieces;
    setVerified(pieces);
  }

  const scanner = useBarcodeScanner({
    disabled: blocked,
    duplicateMessage: (code) => verifiedRef.current.some((piece) => piece.code === code) ? `${code} is already on this transfer.` : undefined,
    async onScan({ code, suggested, signal }) {
      setDispatchError(null);
      if (verifiedRef.current.length >= 500) throw new Error("A transfer can contain up to 500 pieces.");
      const piece = await api<ValidatedDispatchPiece>(`/api/transfers/${transfer.id}/scan`, {
        method: "POST", body: { code }, signal,
      });
      if (!scanOnly) {
        const required = products.filter((product) => product.productId === piece.productId).reduce((sum, product) => sum + product.qty, 0);
        const scanned = verifiedRef.current.filter((item) => item.productId === piece.productId).length;
        if (required && scanned >= required) throw new Error(`The ${planned ? "plan" : "request"} allows only ${required} piece(s) of ${piece.sku}.`);
      }
      updateVerified([...verifiedRef.current, { ...piece, manual: suggested }]);
      return { message: `${piece.code} verified for dispatch.` };
    },
  });
  const checking = scanner.pending > 0;
  const requiredPieces = products.reduce((total, product) => total + product.qty, 0);
  const { name: destination } = transfer.to;
  const ready = canSend && !busy && !editingPlan && !checking;

  function openConfirmation() {
    if (!ready || acting.current || scanner.hasPending()) return;
    setDispatchError(null);
    setConfirming(true);
  }

  function closeConfirmation() {
    if (acting.current) return;
    setConfirming(false);
    setDispatchError(null);
  }

  async function finish(action: "dispatch" | "cancel") {
    if (editingPlan || acting.current || scanner.hasPending()) return;
    if (action === "dispatch" && (!confirming || !canSend || !verifiedRef.current.length)) return;
    acting.current = true;
    setBusy(true);
    setDispatchError(null);
    try {
      await api(`/api/transfers/${transfer.id}/${action}`, {
        method: "POST", body: action === "dispatch" ? { codes: verifiedRef.current.map((piece) => piece.code) } : {},
      });
      updateVerified([]);
      scanner.reset();
      setConfirming(false);
      router.refresh();
    } catch (error) {
      setDispatchError(error instanceof Error ? error.message : "Could not update this transfer.");
    } finally {
      acting.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      <RequestedProducts transferId={transfer.id} location={transfer.from.name} products={products} verifiedCounts={counts} planned={planned} approvedRequest={!transfer.direct}
        actions={canEditPlan && <TransferPlanEditor transfer={transfer} products={products} disabled={busy || confirming || checking} onOpenChange={setEditingPlan} />} />
      <AvailablePieces transferId={transfer.id} source={transfer.from.name} products={products} planned={planned} reserved={Boolean(transfer.reservedAt)}
        scanOnly={scanOnly} dispatched={transfer.items.length}
        selected={scanner.suggestion} verified={new Set(verified.map((piece) => piece.code))}
        disabled={blocked || checking} onPick={scanner.suggest} onRefresh={() => router.refresh()} />
      <section className="panel scroll-mt-5 space-y-3 p-4 sm:p-5" id="verify-barcodes" aria-labelledby="verify-barcodes-title">
        <div>
          <h2 className="display text-xl" id="verify-barcodes-title">Verify barcodes</h2>
          <p className="text-sm text-ink-soft">Scan each piece leaving {transfer.from.name} for {destination}. Stock moves when you confirm dispatch.</p>
        </div>
        <ScanInput scanner={scanner} inputLabel="Piece barcode" inputId="transfer-barcode" large />
        {verified.length > 0 && (
          <ul className="divide-y divide-line rounded-md border border-line" aria-label="Validated dispatch barcodes">
            {verified.map((piece) => (
              <li key={piece.code} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-1">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="code text-sm font-semibold break-all">{piece.code}</span>
                  <span className="text-xs text-leaf">{piece.manual ? "Manually confirmed" : "Verified"}</span>
                </div>
                <button type="button" className="min-h-11 px-2 text-sm font-semibold text-ink-soft underline-offset-4 hover:underline disabled:opacity-50"
                  aria-label={`Remove ${piece.code}`} disabled={blocked || checking} onClick={() => {
                    updateVerified(verifiedRef.current.filter(({ code }) => code !== piece.code));
                    setDispatchError(null);
                  }}>Remove</button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="panel space-y-4 p-4 sm:p-5" aria-labelledby="dispatch-summary-title">
        <h2 className="display text-xl" id="dispatch-summary-title">Dispatch summary</h2>
        <DispatchRoute from={transfer.from.name} to={destination} />
        <div className="space-y-3" aria-live="polite" aria-atomic="true">
          <dl className="grid grid-cols-2 gap-3">
            <div>
              <dt className="text-sm text-ink-soft">Verified designs</dt>
              <dd className="text-lg font-semibold">{designs.size}</dd>
            </div>
            <div>
              <dt className="text-sm text-ink-soft">Verified physical pieces</dt>
              <dd className="text-lg font-semibold">
                {verified.length}{!scanOnly && requiredPieces > 0 && <span className="text-sm font-normal text-ink-soft"> of {requiredPieces}</span>}
              </dd>
            </div>
          </dl>
          {!scanOnly && products.map((product, index) => {
              const count = counts.get(product.productId ?? "") ?? 0;
              return (
                <div key={product.productId ?? index}>
                  <div className="flex flex-wrap items-center justify-between gap-x-3 text-sm">
                    {planned ? <span className="min-w-0 font-semibold break-words">
                      {product.name} <span className="code text-xs text-ink-soft">{product.sku}</span>
                    </span> : <span className="code text-xs font-semibold">{product.sku || product.name || "Product"}</span>}
                    <span className={count === product.qty ? "font-semibold text-leaf" : "text-ink-soft"}>{count} of {product.qty} verified</span>
                  </div>
                  <progress aria-label={`Verification progress for ${product.sku || product.name}`} className="mt-1 block h-2 w-full accent-leaf" value={count} max={product.qty} />
                </div>
              );
            })}
        </div>
        <div className="space-y-3 border-t border-line pt-4">
          <p role="status" className={`text-sm ${ready ? "font-semibold text-leaf" : "text-ink-soft"}`}>
            {busy ? "Updating the transfer…" : checking ? "Waiting for barcode verification." : editingPlan ? "Finish editing the transfer plan."
              : ready ? `Ready to send to ${destination}.` : scanOnly ? "Choose and verify at least one piece to send."
              : `Verify all ${planned ? "planned" : "approved"} quantities before dispatch.`}
          </p>
          {dispatchError && !confirming && <Notice kind="err">{dispatchError}</Notice>}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button type="button" className="btn btn-gold min-h-11 w-full max-w-full sm:w-auto" disabled={confirming || !ready}
              onClick={openConfirmation}>Send {pieceCount(verified.length)} to {destination}</button>
            {canCancel && (
              <button type="button" className="min-h-11 text-sm font-semibold text-madder hover:underline disabled:opacity-50" disabled={blocked || checking}
                onClick={() => window.confirm("Cancel this transfer?") && void finish("cancel")}>Cancel transfer</button>
            )}
          </div>
        </div>
      </section>
      {confirming && (
        <Modal title="Confirm stock dispatch" description={`${transfer.ref} · ${TRANSFER_KIND_LABEL[transferKind(transfer)]}`}
          onClose={closeConfirmation} closeDisabled={busy}>
          <div className="space-y-4">
            <DispatchRoute from={transfer.from.name} to={destination} />
            <section aria-label="Products being dispatched" className="border-t border-line pt-3">
              <h3 className="font-semibold">Products being dispatched</h3>
              <ul className="mt-1 max-h-64 divide-y divide-line overflow-y-auto overscroll-contain">
                {Array.from(designs, ([id, design]) => (
                  <li key={id} className="space-y-1.5 py-2.5 pr-2">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-semibold wrap-break-word">{design.name}</p>
                        <p className="text-xs text-ink-soft">SKU <span className="code break-all">{design.sku}</span></p>
                      </div>
                      <span className="shrink-0 text-sm font-semibold">{pieceCount(design.codes.length)}</span>
                    </div>
                    <ul aria-label={`Barcodes for ${design.sku}`} className="code flex flex-wrap gap-x-3 gap-y-1 text-sm text-ink-soft">
                      {design.codes.map((code) => <li key={code} className="min-w-0 break-all">{code}</li>)}
                    </ul>
                  </li>
                ))}
              </ul>
            </section>
            <p className="flex items-center justify-between gap-3 border-t border-line pt-3 font-semibold">
              Total verified pieces <span className="text-lg">{verified.length}</span>
            </p>
            <Notice kind="warn">Confirm only when these products are ready to leave the source location for the selected destination.</Notice>
            {dispatchError && <Notice kind="err">{dispatchError}</Notice>}
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className="btn btn-ghost min-h-11 grow sm:grow-0" disabled={busy} onClick={closeConfirmation}>Go back</button>
              <button type="button" className="btn btn-gold min-h-11 max-w-full grow sm:grow-0" disabled={!ready} onClick={() => void finish("dispatch")}>
                {busy ? "Dispatching…" : `Confirm dispatch to ${destination}`}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
