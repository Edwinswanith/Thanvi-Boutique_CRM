"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Modal } from "@/components/admin/Modal";
import { Notice } from "@/components/admin/ui";
import { normalizeBarcode } from "@/lib/barcodeScan";
import { api } from "@/lib/http";
import {
  DISCREPANCY_OUTCOMES, INVESTIGATION_NOTE_MAX, INVESTIGATION_NOTE_MIN, describeImpact, outcomeEffect, outcomeHelp, outcomeLabel,
  type DiscrepancyOutcome,
} from "@/lib/transferDiscrepancy";
import type { DiscrepancyPiece, LocationOption } from "@/server/services/transferDiscrepancyView";

type Place = { id: string; name: string };

interface Props {
  transferId: string;
  reference: string;
  source: Place;
  destination: Place;
  /** Missing pieces still waiting for a stock resolution. */
  pieces: DiscrepancyPiece[];
  locations: LocationOption[];
  reviewed: boolean;
  canCorrect: boolean;
  saved: { outcome: DiscrepancyOutcome; note: string; code: string } | null;
}

export function DiscrepancyResolution({ transferId, reference, source, destination, pieces, locations, reviewed, canCorrect, saved }: Props) {
  const router = useRouter();
  const running = useRef(false);
  const [code, setCode] = useState(saved?.code && pieces.some((p) => p.code === saved.code) ? saved.code : pieces[0]?.code ?? "");
  const [outcome, setOutcome] = useState<DiscrepancyOutcome | "">(saved?.outcome ?? "");
  const [note, setNote] = useState(saved?.note ?? "");
  const [scanned, setScanned] = useState("");
  const [chosen, setChosen] = useState("");
  const [searched, setSearched] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const piece = pieces.find((p) => p.code === code);
  const effect = outcome ? outcomeEffect(outcome) : null;
  const choices = locations.filter((l) => outcome !== "found_elsewhere" || (l.id !== source.id && l.id !== destination.id));
  const target: Place | undefined = !effect ? undefined
    : effect.place === "source" ? source
    : effect.place === "destination" || effect.place === "recorded" ? destination
    : choices.find((l) => l.id === (chosen || (outcome === "damaged" ? destination.id : "")));
  const noteOk = note.trim().length >= INVESTIGATION_NOTE_MIN;
  const scanOk = !effect?.scan || normalizeBarcode(scanned) === code;
  const ready = Boolean(outcome && noteOk && piece && effect && target && scanOk && (outcome !== "lost" || searched));
  const impact = outcome ? describeImpact(outcome, piece, target, destination.name) : null;

  async function post(action: "investigate" | "review" | "resolve", body: object, done: string) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setMessage(null);
    try {
      await api(`/api/transfers/${transferId}/${action}`, { method: "POST", body });
      setMessage({ kind: "ok", text: done });
      setConfirming(false);
      setScanned("");
      router.refresh();
    } catch (error) {
      setMessage({ kind: "err", text: error instanceof Error ? error.message : "Could not save" });
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  const resolveBody = () => ({
    code, outcome, note, verifiedCode: scanned,
    ...(effect?.place === "choose" && target ? { locationId: target.id } : {}),
    ...(outcome === "lost" ? { confirmSearch: searched } : {}),
  });

  return (
    <section className="panel space-y-5 p-4 sm:p-5" aria-labelledby="discrepancy-resolution">
      <div>
        <h2 className="display text-xl" id="discrepancy-resolution">Discrepancy investigation and resolution</h2>
        <p className="mt-1 text-sm text-ink-soft">
          Saving notes or marking the discrepancy reviewed never changes stock. Stock changes only when you confirm a resolution for a missing barcode.
        </p>
      </div>

      {pieces.length > 1 && (
        <fieldset>
          <legend className="label">Missing piece</legend>
          <div className="flex flex-wrap gap-2">
            {pieces.map((p) => (
              <label key={p.code} className={"code flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm " + (p.code === code ? "border-madder bg-madder-wash text-madder" : "border-line-strong")}>
                <input type="radio" name="missing-piece" value={p.code} checked={p.code === code} onChange={() => { setCode(p.code); setScanned(""); }} />
                {p.code}
              </label>
            ))}
          </div>
        </fieldset>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <label className="label" htmlFor="investigation-outcome">Investigation result</label>
          <select id="investigation-outcome" className="field min-h-11" value={outcome}
            onChange={(event) => { setOutcome(event.target.value as DiscrepancyOutcome | ""); setChosen(""); setSearched(false); setMessage(null); }}>
            <option value="">Choose what you found…</option>
            {DISCREPANCY_OUTCOMES.map((o) => <option key={o} value={o}>{outcomeLabel(o)}</option>)}
          </select>
          {outcome && <p className="mt-1.5 text-xs text-ink-soft" data-testid="outcome-help">{outcomeHelp(outcome)}</p>}
        </div>
        {pieces.length === 1 && piece && (
          <div>
            <p className="label">Missing barcode</p>
            <p className="code min-h-11 rounded-md border border-madder/30 bg-madder-wash px-3 py-2.5 font-semibold text-madder">{piece.code}</p>
          </div>
        )}
      </div>

      <div>
        <label className="label" htmlFor="investigation-note">Investigation notes (required)</label>
        <textarea id="investigation-note" className="field" rows={3} maxLength={INVESTIGATION_NOTE_MAX} value={note}
          onChange={(event) => setNote(event.target.value)} placeholder="Who you spoke to, where you searched and what you found" />
        <p className={"mt-1 text-xs " + (note && !noteOk ? "text-madder" : "text-ink-soft")}>
          {noteOk ? `${note.trim().length}/${INVESTIGATION_NOTE_MAX}` : `At least ${INVESTIGATION_NOTE_MIN} characters describing what you checked.`}
        </p>
      </div>

      {effect?.place === "choose" && (
        <div>
          <label className="label" htmlFor="resolution-location">{outcome === "damaged" ? "Where is the damaged piece now?" : "Location where the piece was found"}</label>
          <select id="resolution-location" className="field min-h-11" value={chosen || (outcome === "damaged" ? destination.id : "")} onChange={(event) => setChosen(event.target.value)}>
            <option value="">Choose a location…</option>
            {choices.map((l) => <option key={l.id} value={l.id}>{l.name} ({l.code})</option>)}
          </select>
        </div>
      )}

      {effect?.scan && piece && (
        <div>
          <label className="label" htmlFor="resolution-scan">Physical verification: scan the piece</label>
          <input id="resolution-scan" className="field code min-h-11 uppercase" autoComplete="off" spellCheck={false} autoCapitalize="characters"
            placeholder={`Scan or type ${piece.code}`} value={scanned} onChange={(event) => setScanned(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }} aria-describedby="resolution-scan-status" />
          <p id="resolution-scan-status" className={"mt-1 text-xs " + (scanned && !scanOk ? "text-madder" : scanOk && scanned ? "text-leaf" : "text-ink-soft")} role="status">
            {!scanned ? "The barcode on the physical tag must match before the correction can be confirmed."
              : scanOk ? "Barcode matches the missing piece." : `This is not ${piece.code}. Check the tag.`}
          </p>
        </div>
      )}

      {outcome === "lost" && (
        <label className="flex items-start gap-3 rounded-md border border-madder/30 bg-madder-wash/50 p-3 text-sm">
          <input type="checkbox" className="mt-1" checked={searched} onChange={(event) => setSearched(event.target.checked)} />
          <span>I confirm {source.name}, {destination.name} and the delivery were physically searched and the piece was not found.</span>
        </label>
      )}

      {impact && (
        <div className="rounded-md border border-gold/40 bg-gold-wash/60 p-4 text-sm" data-testid="impact-preview" aria-live="polite">
          <p className="font-semibold">Inventory impact</p>
          <dl className="mt-2 grid gap-x-4 gap-y-1.5 sm:grid-cols-[9rem_1fr]">
            <dt className="text-ink-soft">Barcode</dt><dd className="code font-semibold">{code}</dd>
            <dt className="text-ink-soft">Current state</dt><dd>{impact.current}</dd>
            <dt className="text-ink-soft">After resolution</dt><dd className="font-semibold">{impact.proposed}</dd>
            {impact.stock && <><dt className="text-ink-soft">Stock change</dt><dd>{impact.stock}</dd></>}
            {effect && <><dt className="text-ink-soft">Barcode identity</dt><dd>Keeps barcode {code}. No new barcode is created.</dd></>}
          </dl>
        </div>
      )}

      {effect && !canCorrect && <Notice kind="warn">Only a manager who can approve stock adjustments can confirm this correction. Save your notes so they can complete it.</Notice>}
      {message && <Notice kind={message.kind}>{message.text}</Notice>}

      <div className="flex flex-wrap gap-2 border-t border-line pt-4">
        <button type="button" className="btn btn-ghost min-h-11" disabled={busy || !outcome || !noteOk}
          onClick={() => void post("investigate", { outcome, note, ...(code ? { code } : {}) }, "Investigation notes saved. Stock has not changed.")}>
          Save investigation notes
        </button>
        {!reviewed && (
          <button type="button" className="btn btn-ghost min-h-11" disabled={busy || !outcome || !noteOk}
            onClick={() => void post("review", { outcome, note }, "Discrepancy marked reviewed. Stock has not changed.")}>
            Mark discrepancy reviewed
          </button>
        )}
        {effect && (
          <button type="button" className="btn btn-primary min-h-11" disabled={busy || !ready || !canCorrect} onClick={() => setConfirming(true)}>
            Review resolution
          </button>
        )}
      </div>

      {confirming && impact && effect && (
        <Modal title="Confirm inventory correction" onClose={() => { if (!busy) setConfirming(false); }}>
          <div className="space-y-4 text-sm">
            <p>This updates the stock record for one piece on <span className="code">{reference}</span>. It is recorded in the audit history under your name.</p>
            <dl className="grid gap-x-4 gap-y-1.5 rounded-md border border-line bg-paper p-3 sm:grid-cols-[9rem_1fr]">
              <dt className="text-ink-soft">Barcode</dt><dd className="code font-semibold">{code}</dd>
              <dt className="text-ink-soft">Result</dt><dd>{outcomeLabel(outcome as DiscrepancyOutcome)}</dd>
              <dt className="text-ink-soft">Current state</dt><dd>{impact.current}</dd>
              <dt className="text-ink-soft">New state</dt><dd className="font-semibold">{impact.proposed}</dd>
              <dt className="text-ink-soft">Stock change</dt><dd>{impact.stock}</dd>
            </dl>
            {message?.kind === "err" && <Notice kind="err">{message.text}</Notice>}
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className="btn btn-ghost min-h-11" autoFocus disabled={busy} onClick={() => setConfirming(false)}>Go back</button>
              <button type="button" className={(outcome === "lost" ? "btn btn-danger" : "btn btn-primary") + " min-h-11"} disabled={busy}
                onClick={() => void post("resolve", resolveBody(), `${code} resolved: ${outcomeLabel(outcome as DiscrepancyOutcome)}.`)}>
                {outcome === "lost" ? "Confirm write-off" : "Confirm inventory correction"}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </section>
  );
}
