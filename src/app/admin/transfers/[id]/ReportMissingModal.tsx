"use client";

import { useId, useState } from "react";
import { Modal } from "@/components/admin/Modal";
import { Notice } from "@/components/admin/ui";
import {
  SHORTAGE_NOTE_MAX, SHORTAGE_OTHER_NOTE_MIN, SHORTAGE_REASON_LABEL, SHORTAGE_REASONS, type ShortageReason,
} from "@/lib/transferDiscrepancy";

export interface MissingPiece {
  code: string;
  name: string;
  sku: string;
  photoId: string | null;
}

interface Props {
  transferId: string;
  reference: string;
  from: string;
  to: string;
  /** All pieces dispatched on this transfer. */
  expected: number;
  /** Confirmed received in earlier batches. */
  received: number;
  /** Verified in this batch; they are received together with the report. */
  verified: number;
  missing: MissingPiece[];
  busy: boolean;
  error: string | null;
  onKeepOpen: () => void;
  onConfirm: (report: { reason: ShortageReason; note: string }) => void;
}

/** Report the pieces that did not arrive. The barcodes come from the transfer; the employee adds what they observed. */
export function ReportMissingModal({ transferId, reference, from, to, expected, received, verified, missing, busy, error, onKeepOpen, onConfirm }: Props) {
  const id = useId();
  const [reason, setReason] = useState<ShortageReason | "">("");
  const [note, setNote] = useState("");
  const noteRequired = reason === "other";
  const noteShort = noteRequired && note.trim().length < SHORTAGE_OTHER_NOTE_MIN;
  const ready = Boolean(reason) && !noteShort && missing.length > 0;
  const groups = new Map<string, MissingPiece[]>();
  for (const piece of missing) groups.set(piece.sku || piece.code, [...(groups.get(piece.sku || piece.code) ?? []), piece]);

  const summary = [
    { label: "Expected", value: expected, tone: "" },
    { label: "Received", value: received, tone: "text-leaf" },
    ...(verified ? [{ label: "Verified now", value: verified, tone: "text-leaf" }] : []),
    { label: "Missing", value: missing.length, tone: "text-madder" },
  ];

  return (
    <Modal title="Report missing pieces" wide closeDisabled={busy} onClose={onKeepOpen}
      description={`${reference} · ${from} → ${to}`}>
      <form className="space-y-5 text-sm" onSubmit={(event) => {
        event.preventDefault();
        if (ready && !busy) onConfirm({ reason: reason as ShortageReason, note: note.trim() });
      }}>
        <dl aria-label="Piece counts" className={"grid divide-x divide-line overflow-hidden rounded-md border border-gold/40 bg-gold-wash/40 text-center " + (verified ? "grid-cols-4" : "grid-cols-3")}>
          {summary.map(({ label, value, tone }) => (
            <div key={label} className="flex flex-col-reverse px-2 py-2.5">
              <dt className="text-xs text-ink-soft">{label}</dt>
              <dd className={"code text-2xl font-semibold " + tone}>{value}</dd>
            </div>
          ))}
        </dl>
        {verified > 0 && (
          <p className="-mt-3 text-xs text-ink-soft">The {verified} {verified === 1 ? "piece" : "pieces"} verified in this batch will be received when you confirm.</p>
        )}

        <section aria-labelledby={`${id}-pieces`}>
          <h3 id={`${id}-pieces`} className="mb-2 font-semibold">Pieces that did not arrive</h3>
          <ul aria-label="Missing products" className="max-h-64 divide-y divide-line overflow-y-auto rounded-md border border-line">
            {[...groups.values()].map((group) => (
              <li key={group[0].sku || group[0].code} className="flex items-start gap-3 p-3">
                {group[0].photoId ? (
                  // eslint-disable-next-line @next/next/no-img-element -- Transfer-scoped image from GridFS.
                  <img className="h-16 w-12 shrink-0 rounded object-cover" src={`/api/transfers/${transferId}/photos/${group[0].photoId}`} alt={group[0].name} />
                ) : <div className="zari h-16 w-12 shrink-0 rounded opacity-30" aria-hidden />}
                <div className="min-w-0 flex-1">
                  <p className="font-semibold break-words">{group[0].name}</p>
                  <p className="code text-xs text-ink-soft">{group[0].sku ? `SKU ${group[0].sku}` : "SKU unavailable"}</p>
                  <ul className="mt-1.5 flex flex-wrap gap-1.5" aria-label={`Missing barcodes for ${group[0].name}`}>
                    {group.map((piece) => (
                      <li key={piece.code} className="inline-flex items-center gap-1.5 rounded border border-madder/30 bg-madder-wash px-2 py-0.5 text-xs text-madder">
                        <span className="code font-semibold">{piece.code}</span><span>Not received</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </li>
            ))}
          </ul>
        </section>

        <div>
          <label className="block font-semibold" htmlFor={`${id}-reason`}>Reason for reporting</label>
          <select id={`${id}-reason`} className="field mt-1 min-h-11 w-full" required value={reason} disabled={busy}
            onChange={(event) => setReason(event.target.value as ShortageReason | "")}>
            <option value="">Choose what you observed</option>
            {SHORTAGE_REASONS.map((key) => <option key={key} value={key}>{SHORTAGE_REASON_LABEL[key]}</option>)}
          </select>
          {reason === "wrong_product" && (
            <p className="mt-1 text-xs text-ink-soft">Do not scan the wrong product into stock here. Keep it aside; the manager will check it during the review.</p>
          )}
        </div>

        <div>
          <label className="block font-semibold" htmlFor={`${id}-note`}>
            Additional notes {noteRequired ? <span className="font-normal text-madder">(required for Other)</span> : <span className="font-normal text-ink-soft">(optional)</span>}
          </label>
          <textarea id={`${id}-note`} className="field mt-1 min-h-20 w-full" rows={3} maxLength={SHORTAGE_NOTE_MAX} value={note} disabled={busy}
            required={noteRequired} aria-invalid={noteShort && note.length > 0 ? true : undefined}
            placeholder="Explain what you observed during receiving..." onChange={(event) => setNote(event.target.value)} />
          {noteShort && <p className="mt-1 text-xs text-madder">Add at least {SHORTAGE_OTHER_NOTE_MIN} characters explaining what happened.</p>}
        </div>

        <div className="rounded-md border border-gold/40 bg-gold-wash/40 px-3 py-2.5">
          <p>Keep the transfer open if more pieces may arrive. Confirming missing pieces closes the receiving operation with a shortage and sends the missing pieces for Manager Head review.</p>
          <p className="mt-1 text-ink-soft">This is a report, not a write-off. The pieces stay on record until the Manager Head finds and resolves them.</p>
        </div>

        {error && <Notice kind="err">{error}</Notice>}

        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="btn btn-ghost min-h-11" autoFocus disabled={busy} onClick={onKeepOpen}>Keep transfer open</button>
          <button type="submit" className="btn btn-danger min-h-11" disabled={busy || !ready}>
            {busy ? "Reporting…" : `Confirm ${missing.length} missing`}
          </button>
        </div>
      </form>
    </Modal>
  );
}
