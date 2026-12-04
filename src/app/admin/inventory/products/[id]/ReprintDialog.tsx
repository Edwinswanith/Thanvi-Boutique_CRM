"use client";

import { useEffect, useRef, useState } from "react";
import { Modal } from "@/components/admin/Modal";
import { Notice } from "@/components/admin/ui";
import { api } from "@/lib/http";
import { labelBatches } from "@/lib/receiptLabels";
import type { ReprintPlan } from "@/server/services/labelReprints";

type Request = { source: "piece" | "selection"; codes: string[] } | { source: "receipt"; receiptRef: string };

const labels = (n: number) => `${n} barcode ${n === 1 ? "label" : "labels"}`;

/**
 * Summary → confirm → print sheet. The server re-checks every code and records
 * the reprint; the print sheet only draws the pieces' existing permanent codes.
 */
export function ReprintDialog({ request, onClose }: { request: Request; onClose: () => void }) {
  const [plan, setPlan] = useState<ReprintPlan | null>(null);
  const [sheet, setSheet] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);

  const key = JSON.stringify(request.source === "receipt" ? { receiptRef: request.receiptRef } : { codes: request.codes });
  useEffect(() => {
    const controller = new AbortController();
    const body = JSON.parse(key) as object;
    api<ReprintPlan>("/api/inventory/labels/plan", { method: "POST", body, signal: controller.signal })
      .then(setPlan).catch((err) => { if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Could not check the labels"); });
    return () => controller.abort();
  }, [key]);

  async function confirm() {
    if (!plan?.printable.length || running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      const done = await api<{ codes: string[] }>("/api/inventory/labels/reprint", {
        method: "POST",
        body: { codes: plan.printable, source: request.source, ...(plan.receiptRef ? { receiptRef: plan.receiptRef } : {}) },
      });
      setSheet(done.codes);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not reprint");
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  const title = request.source === "receipt" ? `Reprint labels from ${request.receiptRef}` : "Reprint barcode labels";
  return (
    <Modal title={title} onClose={() => { if (!busy) onClose(); }}>
      <div className="space-y-4 text-sm" data-testid="reprint-dialog">
        {!plan && !error && <p className="text-ink-soft" role="status">Checking the selected pieces…</p>}
        {plan && !sheet && (
          <>
            <p>
              Reprints use each piece&apos;s original barcode. No new barcode, SKU or piece is created, and stock quantities do not change.
            </p>
            <div className="rounded-md border border-line bg-paper p-3">
              <p className="font-semibold" data-testid="reprint-count">{labels(plan.printable.length)} to print</p>
              {plan.printable.length > 0 && (
                <ul aria-label="Barcodes to reprint" className="code mt-2 grid max-h-44 grid-cols-2 gap-x-4 gap-y-0.5 overflow-y-auto sm:grid-cols-3">
                  {plan.printable.map((code) => <li key={code}>{code}</li>)}
                </ul>
              )}
            </div>
            {plan.blocked.length > 0 && (
              <div className="rounded-md border border-madder/30 bg-madder-wash/50 p-3">
                <p className="font-semibold text-madder">{plan.blocked.length} not included</p>
                <ul className="mt-1 max-h-32 space-y-0.5 overflow-y-auto">
                  {plan.blocked.map((b, i) => <li key={b.code || i}>{b.code && <span className="code font-semibold">{b.code}: </span>}{b.reason}</li>)}
                </ul>
              </div>
            )}
          </>
        )}
        {sheet && (
          <Notice kind="ok">Reprint recorded. {labels(sheet.length)} ready to print.</Notice>
        )}
        {error && <Notice kind="err">{error}</Notice>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="btn btn-ghost min-h-11" disabled={busy} onClick={onClose}>{sheet ? "Close" : "Cancel"}</button>
          {sheet ? (
            labelBatches(sheet).map(batch => <a key={batch.href} className="btn btn-primary min-h-11" href={batch.href} target="_blank" rel="noopener">
              {batch.codes.length === sheet.length ? "Open print sheet" : batch.label}
            </a>)
          ) : (
            <button type="button" className="btn btn-primary min-h-11" disabled={busy || !plan?.printable.length} onClick={() => void confirm()}>
              {plan?.printable.length ? `Reprint ${labels(plan.printable.length)}` : "Nothing to reprint"}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}

/** A button that opens the reprint summary for one receipt or a fixed set of codes. */
export function ReprintButton({ request, label, className = "btn btn-ghost", disabled }: {
  request: Request; label: string; className?: string; disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} disabled={disabled} onClick={() => setOpen(true)}>{label}</button>
      {open && <ReprintDialog request={request} onClose={() => setOpen(false)} />}
    </>
  );
}
