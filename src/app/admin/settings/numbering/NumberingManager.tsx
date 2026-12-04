"use client";

import { useState } from "react";
import { Barcode } from "@/components/Barcode";
import { isBarcodeText } from "@/lib/barcodeScan";
import { formatSeriesCode, isCode39Safe } from "@/lib/code39";
import { api } from "@/lib/http";
import { DEFAULT_NUMBERING, MAX_NUMBER_SEQUENCE, NUMBERING_SEPARATORS, SKU_LENGTH_LIMIT, formatPiece, formatSku, needsLabelReview, type NumberingPolicy } from "@/lib/skuNumbering";
import { numberingPolicySchema } from "@/lib/validation/skuNumbering";
import type { SeriesView } from "@/server/services/numberSeries";

interface Props {
  initial: SeriesView[];
  canEdit: boolean;
  canManageBarcodePolicy: boolean;
}

export function NumberingManager({ initial, canEdit, canManageBarcodePolicy }: Props) {
  const [series, setSeries] = useState(initial);
  const sku = series.find((s) => s.key === "sku");
  const others = series.filter((s) => s.key !== "sku");
  const replace = (s: SeriesView) => setSeries((prev) => prev.map((p) => (p.key === s.key ? s : p)));

  return (
    <div className="space-y-8">
      {sku && <SeriesEditor series={sku} canEdit={canEdit} canManageBarcodePolicy={canEdit && canManageBarcodePolicy} onSaved={replace} featured />}
      <section className="rise rise-3">
        <h2 className="display mb-3 text-2xl">Other series</h2>
        <div className="grid gap-4 md:grid-cols-2">
          {others.map((s) => <SeriesEditor key={s.key} series={s} canEdit={canEdit} onSaved={replace} />)}
        </div>
      </section>
    </div>
  );
}

interface EditorProps {
  series: SeriesView;
  canEdit: boolean;
  featured?: boolean;
  canManageBarcodePolicy?: boolean;
  onSaved: (s: SeriesView) => void;
}

function SeriesEditor({ series, canEdit, featured, canManageBarcodePolicy, onSaved }: EditorProps) {
  const [prefix, setPrefix] = useState(series.prefix);
  const [next, setNext] = useState(String(series.next));
  const [padding, setPadding] = useState(String(series.padding));
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [policy, setPolicy] = useState(series.inventoryNumbering ?? DEFAULT_NUMBERING);

  const nextNum = Number.parseInt(next, 10);
  const pad = Number.parseInt(padding, 10);
  const prefixOk = isCode39Safe(prefix);
  const seriesValid = prefixOk && Number.isInteger(nextNum) && nextNum >= 0 && nextNum <= MAX_NUMBER_SEQUENCE && Number.isInteger(pad) && pad >= 1 && pad <= 10;
  const preview = seriesValid ? (featured ? formatSku(prefix.trim(), nextNum, pad, policy.skuSeparator) : formatSeriesCode(prefix, nextNum, pad)) : "";
  const policyValid = numberingPolicySchema.safeParse(policy).success;
  const labelFits = preview.length <= SKU_LENGTH_LIMIT && isBarcodeText(formatPiece(preview, MAX_NUMBER_SEQUENCE, policy.piece));
  const valid = seriesValid && (!featured || policyValid && labelFits);
  const dirty = prefix !== series.prefix || nextNum !== series.next || pad !== series.padding ||
    !!canManageBarcodePolicy && JSON.stringify(policy) !== JSON.stringify(series.inventoryNumbering);

  async function save() {
    if (nextNum < series.next && !window.confirm(`Moving the start back from ${series.next} to ${nextNum} can create duplicate codes. Continue?`)) return;
    setBusy(true);
    setMsg(null);
    try {
      const saved = await api<SeriesView>(`/api/number-series/${encodeURIComponent(series.key)}`, {
        method: "PATCH",
        body: { prefix, next: nextNum, padding: pad, ...(featured ? { expectedNext: series.next } : {}),
          ...(canManageBarcodePolicy ? { inventoryNumbering: policy } : {}) },
      });
      onSaved(saved);
      setPrefix(saved.prefix);
      setMsg({ ok: true, text: "Saved" });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Could not save" });
    } finally {
      setBusy(false);
    }
  }

  const fields = (
    <div className={`grid gap-3 ${featured ? "sm:grid-cols-3" : "grid-cols-3"}`}>
      <div>
        <label className="label" htmlFor={`${series.key}-prefix`}>Prefix</label>
        <input id={`${series.key}-prefix`} className={`field code uppercase ${prefixOk ? "" : "border-madder"}`} maxLength={10}
          disabled={!canEdit} value={prefix} onChange={(e) => setPrefix(e.target.value.toUpperCase())} />
      </div>
      <div>
        <label className="label" htmlFor={`${series.key}-next`}>Next number</label>
        <input id={`${series.key}-next`} className="field code" inputMode="numeric" disabled={!canEdit} value={next}
          onChange={(e) => setNext(e.target.value.replace(/\D/g, ""))} />
      </div>
      <div>
        <label className="label" htmlFor={`${series.key}-pad`}>Digits</label>
        <input id={`${series.key}-pad`} className="field code" type="number" min={1} max={10} disabled={!canEdit} value={padding}
          onChange={(e) => setPadding(e.target.value)} />
      </div>
    </div>
  );

  const footer = canEdit && (
    <div className="mt-4 flex items-center justify-between">
      <span className="text-sm">
        {!prefixOk && <span className="text-madder">Only Code 39 characters are allowed in the prefix.</span>}
        {featured && seriesValid && (!policyValid || !labelFits) && <span className="text-madder">Check the piece sequence and code lengths.</span>}
        {msg && <span role="status" className={msg.ok ? "text-leaf" : "text-madder"}>{msg.text}</span>}
      </span>
      <button className="btn btn-primary" disabled={!valid || !dirty || busy} onClick={save}>{busy ? "Saving…" : canManageBarcodePolicy ? "Save SKU & barcode settings" : "Save"}</button>
    </div>
  );

  if (!featured) {
    return (
      <article className="panel p-5">
        <div className="mb-3 flex items-baseline justify-between">
          <p className="font-semibold">{series.label}</p>
          <p className="code text-sm text-gold">{preview || "—"}</p>
        </div>
        {fields}
        {footer}
      </article>
    );
  }

  return (
    <section className="panel rise rise-1 grid overflow-hidden lg:grid-cols-[1fr_340px]">
      <div className="p-6">
        <h2 className="display mb-1 text-3xl">{canManageBarcodePolicy ? "SKU & Barcode settings" : series.label}</h2>
        <p className="mb-5 text-sm text-ink-soft">New products use the formats below. Restocks continue the format saved for each SKU.</p>
        {canManageBarcodePolicy && <h3 className="mb-2 font-semibold">Product SKU</h3>}
        {fields}
        {canManageBarcodePolicy && <BarcodePolicyFields policy={policy} update={setPolicy} disabled={busy} />}
        {footer}
      </div>
      <LabelPreview piece={valid ? formatPiece(preview, policy.piece.start, policy.piece) : ""} />
    </section>
  );
}

function BarcodePolicyFields({ policy, update, disabled }: { policy: NumberingPolicy; update: (policy: NumberingPolicy) => void; disabled: boolean }) {
  const updatePiece = (fields: Partial<NumberingPolicy["piece"]>) => update({ ...policy, piece: { ...policy.piece, ...fields } });
  return (
    <fieldset disabled={disabled} className="mt-3 space-y-5">
      <label className="block text-xs font-semibold">SKU format
        <select className="field mt-1 block sm:max-w-sm" value={policy.skuSeparator}
          onChange={event => update({ ...policy, skuSeparator: event.target.value as NumberingPolicy["skuSeparator"] })}>
          <option value="">Prefix + number</option>
          {NUMBERING_SEPARATORS.map(separator => <option key={separator} value={separator}>Prefix + {separator} + number</option>)}
        </select>
      </label>
      <div className="space-y-2 border-t border-line pt-4">
        <h3 className="font-semibold">Piece barcode</h3>
        <label className="block text-xs font-semibold">Piece format<select className="field mt-1 block sm:max-w-sm" value={policy.piece.order}
          onChange={event => updatePiece({ order: event.target.value as NumberingPolicy["piece"]["order"] })}>
          <option value="sku-first">SKU + separator + sequence</option><option value="sequence-first">Sequence + separator + SKU</option>
        </select></label>
        <div className="grid grid-cols-3 gap-3">
          <label className="text-xs font-semibold">Separator<select className="field code mt-1" value={policy.piece.separator}
            onChange={event => updatePiece({ separator: event.target.value as NumberingPolicy["piece"]["separator"] })}>
            {NUMBERING_SEPARATORS.map(separator => <option key={separator}>{separator}</option>)}
          </select></label>
          <label className="text-xs font-semibold">Piece digits<input className="field code mt-1" type="number" min={1} max={10}
            value={policy.piece.digits || ""} onChange={event => updatePiece({ digits: Number(event.target.value) })} /></label>
          <label className="text-xs font-semibold">Start at<input className="field code mt-1" type="number" min={1} max={MAX_NUMBER_SEQUENCE}
            value={policy.piece.start || ""} onChange={event => updatePiece({ start: Number(event.target.value) })} /></label>
        </div>
      </div>
      <div className="space-y-2 border-t border-line pt-4">
        <h3 className="font-semibold">Receiving permissions</h3>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={policy.allowCustomSku}
          onChange={event => update({ ...policy, allowCustomSku: event.target.checked, defaultMethod: event.target.checked ? policy.defaultMethod : "automatic" })} /> Allow custom product SKUs</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={policy.allowManual}
          onChange={event => update({ ...policy, allowManual: event.target.checked,
            defaultMethod: !event.target.checked && policy.defaultMethod === "manual" ? "automatic" : policy.defaultMethod })} /> Allow manual individual barcodes</label>
        <label className="block text-xs font-semibold">Default numbering method<select className="field mt-1 block sm:max-w-sm" value={policy.defaultMethod}
          onChange={event => update({ ...policy, defaultMethod: event.target.value as NumberingPolicy["defaultMethod"] })}>
          <option value="automatic">Automatic generation</option>
          {policy.allowCustomSku && <option value="custom-sku">Custom SKU</option>}
          {policy.allowCustomSku && policy.allowManual && <option value="manual">Custom SKU and individual barcodes</option>}
        </select></label>
      </div>
    </fieldset>
  );
}

function LabelPreview({ piece }: { piece: string }) {
  return (
    <div className="relative flex flex-col items-center justify-center gap-3 bg-ink px-6 py-8">
      <div className="zari absolute inset-y-0 left-0 w-1.5" aria-hidden />
      <p className="text-xs font-semibold text-gold-bright">Code 39 label preview</p>
      <div className="min-h-[25mm] w-[50mm] max-w-full rounded-sm bg-white px-[2mm] py-[1.5mm]">
        <div className="flex items-baseline justify-between text-[10px] text-ink">
          <span className="display text-sm">Thanvi</span>
          <span className="code">MRP ₹ 4,850</span>
        </div>
        <p className="truncate text-[11px] text-ink-soft">Kanchipuram silk · Peacock blue</p>
        {piece ? <Barcode value={piece} height={10} className="mt-2 [&_svg]:h-auto [&_svg]:w-full" /> : <p className="py-6 text-center text-xs text-madder">Fix the settings to preview</p>}
      </div>
      <p className="text-center text-xs text-paper/60">First piece of the next product <span className="code text-paper">{piece || "—"}</span></p>
      {needsLabelReview(piece) && <p className="text-center text-xs text-gold-bright">Long code. Check a printed 50 × 25 mm sample.</p>}
    </div>
  );
}
