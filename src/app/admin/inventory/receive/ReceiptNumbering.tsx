"use client";

import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { ScanInput } from "@/components/admin/ScanInput";
import { useBarcodeScanner } from "@/components/admin/useBarcodeScanner";
import { api } from "@/lib/http";
import { MAX_NUMBER_SEQUENCE, NUMBERING_SEPARATORS, SKU_LENGTH_LIMIT, needsLabelReview, type NumberingMethod, type NumberingPolicy, type NumberingSeparator } from "@/lib/skuNumbering";
import { numberingPreviewSchema } from "@/lib/validation/inventory";
import { manualPieceCode, type ReceivingNumbering } from "@/lib/validation/skuNumbering";
import type { getReceivingNumbering } from "@/server/services/inventoryNumbering";

export type ReceivingOptions = Awaited<ReturnType<typeof getReceivingNumbering>>;
export type NumberingDraft = {
  method: NumberingMethod;
  sku: string;
  codes: string[];
  supplierReference: string;
  overridePiece: boolean;
  start: string;
  digits: string;
  separator: NumberingSeparator;
};

export function numberingDraft(options: ReceivingOptions, existing = false): NumberingDraft {
  return { method: existing ? "automatic" : options.defaultMethod, sku: "", codes: [], supplierReference: "",
    overridePiece: false, start: String(options.piece.start), digits: String(options.piece.digits), separator: options.piece.separator };
}

export function receivingNumberingInput(draft: NumberingDraft, existing: boolean, piece: NumberingPolicy["piece"]): ReceivingNumbering {
  if (draft.method === "manual") return { method: "manual", ...(!existing ? { sku: draft.sku } : {}), codes: draft.codes };
  if (draft.method === "custom-sku" && !existing) {
    return { method: "custom-sku", sku: draft.sku, ...(draft.overridePiece ? { piece: {
      order: piece.order, start: Number(draft.start), digits: Number(draft.digits), separator: draft.separator,
    } } : {}) };
  }
  return { method: "automatic" };
}

const methodNames: Record<NumberingMethod, string> = {
  automatic: "Automatic generation", "custom-sku": "Custom SKU", manual: "Custom SKU and individual barcodes",
};

export function ReceiptNumbering({ options, draft, setDraft, locationId, quantity, existing, existingSku, disabled }: {
  options: ReceivingOptions;
  draft: NumberingDraft;
  setDraft: Dispatch<SetStateAction<NumberingDraft>>;
  locationId: string;
  quantity: number;
  existing: boolean;
  existingSku: string;
  disabled: boolean;
}) {
  const available = ["automatic" as const, ...(!existing && options.allowCustomSku ? ["custom-sku" as const] : []),
    ...(options.allowManual && (existing || options.allowCustomSku) ? ["manual" as const] : [])];
  const accepted = useRef(draft.codes);
  const update = (values: Partial<NumberingDraft>) => setDraft(current => ({ ...current, ...values }));
  const scanner = useBarcodeScanner({ disabled: disabled || draft.method !== "manual",
    async onScan({ code }) {
      const validatedCode = manualPieceCode.safeParse(code);
      if (!validatedCode.success) throw new Error(validatedCode.error.issues[0].message);
      if (accepted.current.includes(code)) throw new Error(`Barcode ${code} is already in this receipt.`);
      if (accepted.current.length >= quantity) throw new Error(`All ${quantity} pieces already have barcodes. Remove a row to replace a code.`);
      accepted.current = [...accepted.current, code];
      update({ codes: accepted.current });
      return { message: `Added ${code}.`, warning: needsLabelReview(code) };
    },
  });
  const body = { locationId, quantity, ...(existing ? { existingSku } : {}), numbering: receivingNumberingInput(draft, existing, options.piece) };
  const validated = numberingPreviewSchema.safeParse(body);
  const key = validated.success && (draft.method !== "manual" || draft.codes.length === quantity) ? JSON.stringify(validated.data) : "";
  const [checked, setChecked] = useState<{ key: string; result?: { sku: string; codes: string[] }; error?: string } | null>(null);
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api<{ sku: string; codes: string[] }>("/api/inventory/receive/preview", { method: "POST", body: JSON.parse(key), signal: controller.signal })
        .then(result => { if (!controller.signal.aborted) setChecked({ key, result }); })
        .catch(error => { if (!controller.signal.aborted) setChecked({ key, error: error instanceof Error ? error.message : "Could not preview the codes" }); });
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [key]);
  const preview = key && key === checked?.key ? checked.result : undefined;
  const error = key && key === checked?.key ? checked.error : undefined;
  const longCodes = draft.method === "manual" ? draft.codes.some(needsLabelReview) : preview?.codes.some(needsLabelReview);

  return (
    <fieldset className="min-w-0 space-y-3 rounded-md border border-line p-4" disabled={disabled}>
      <legend className="px-1 text-sm font-semibold">SKU &amp; Barcode configuration</legend>
      {available.length > 1 ? (
        <div className="sm:max-w-sm">
          <label htmlFor="receive-numbering-method" className="label">Numbering method</label>
          <select id="receive-numbering-method" className="field" value={draft.method} disabled={scanner.pending > 0}
            onChange={event => { accepted.current = []; scanner.reset(); update({ method: event.target.value as NumberingMethod, codes: [] }); }}>
            {available.map(method => <option key={method} value={method}>{method === "manual" && existing ? "Individual barcodes" : methodNames[method]}</option>)}
          </select>
        </div>
      ) : <p className="text-sm font-semibold">Automatic generation</p>}
      {!existing && draft.method !== "automatic" && (
        <div className="sm:max-w-sm">
          <label htmlFor="receive-custom-sku" className="label">Custom product SKU</label>
          <input id="receive-custom-sku" className="field code uppercase" maxLength={SKU_LENGTH_LIMIT} value={draft.sku}
            onChange={event => update({ sku: event.target.value.toUpperCase() })} placeholder="SILK-BLUE-101" required />
          {!validated.success && draft.sku.trim() && validated.error.issues.some(issue => issue.path.join(".") === "numbering.sku") &&
            <p className="mt-1 text-xs text-madder">Use Code 39 characters and up to 30 characters for the SKU.</p>}
        </div>
      )}
      {draft.method === "custom-sku" && !existing && (
        <div className="space-y-2">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.overridePiece}
            onChange={event => update({ overridePiece: event.target.checked })} /> Choose piece numbering for this product</label>
          {draft.overridePiece && (
            <div className="grid grid-cols-3 gap-2.5">
              <label className="text-xs font-semibold">Start at<input className="field code mt-1" type="number" min={1} max={MAX_NUMBER_SEQUENCE}
                value={draft.start} required onChange={event => update({ start: event.target.value })} /></label>
              <label className="text-xs font-semibold">Digits<input className="field code mt-1" type="number" min={1} max={10}
                value={draft.digits} required onChange={event => update({ digits: event.target.value })} /></label>
              <label className="text-xs font-semibold">Separator<select className="field code mt-1" value={draft.separator}
                onChange={event => update({ separator: event.target.value as NumberingSeparator })}>
                {NUMBERING_SEPARATORS.map(separator => <option key={separator}>{separator}</option>)}
              </select></label>
            </div>
          )}
        </div>
      )}
      {draft.method === "manual" && (
        <div className="space-y-2">
          <p className="text-sm font-semibold">{draft.codes.length} of {quantity || 0} pieces entered</p>
          <ScanInput scanner={scanner} label="Add barcode" inputLabel="Individual piece barcode" />
          {!!draft.codes.length && <ol className="max-h-44 divide-y divide-line overflow-auto rounded-md border border-line bg-card" aria-label="Entered barcodes">
            {draft.codes.map((code, index) => <li key={code} className="flex items-center justify-between gap-3 px-3 py-1.5 text-sm">
              <span className="code break-all">{index + 1}. {code}</span>
              <button type="button" className="shrink-0 text-xs text-madder underline" disabled={scanner.pending > 0}
                aria-label={`Remove ${code}`} onClick={() => { accepted.current = draft.codes.filter(value => value !== code); update({ codes: accepted.current }); scanner.reset(); scanner.focus(); }}>Remove</button>
            </li>)}
          </ol>}
        </div>
      )}
      <div className="text-xs text-ink-soft" aria-live="polite">
        {error && <p className="text-madder" role="alert">{error}</p>}
        {preview && <p className="break-words"><strong>Preview</strong> {draft.method === "manual"
          ? `${preview.codes.length} barcodes available. `
          : <><span className="code">{preview.sku}</span> · {preview.codes.slice(0, 3).map(code => <span className="code" key={code}>{code} </span>)}
            {preview.codes.length > 3 ? `+ ${preview.codes.length - 3} more. ` : " "}</>}
          Codes are checked again on receiving.</p>}
        {key && !preview && !error && <p>Checking code preview…</p>}
        {longCodes && <p className="mt-1 text-madder">Long barcodes may print too narrowly on 50 × 25 mm labels. Check a sample before printing the batch.</p>}
      </div>
      <details className="text-xs text-ink-soft">
        <summary className="cursor-pointer font-semibold">Supplier reference (optional)</summary>
        <label className="mt-2 block">Shared supplier label<input className="field code mt-1" maxLength={100} value={draft.supplierReference}
          onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }} onChange={event => update({ supplierReference: event.target.value })} /></label>
        <p className="mt-1">Enter a shared supplier label here and give each physical piece its own barcode.</p>
      </details>
    </fieldset>
  );
}
