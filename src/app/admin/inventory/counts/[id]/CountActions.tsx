"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { ScanInput } from "@/components/admin/ScanInput";
import { Notice } from "@/components/admin/ui";
import { useBarcodeScanner } from "@/components/admin/useBarcodeScanner";
import { api } from "@/lib/http";
import type { CountScanResult, getStockCount } from "@/server/services/stockCounts";

type Count = Awaited<ReturnType<typeof getStockCount>>;
interface CountedScan { code: string; label: "" | "Found" | "Unexpected" | "Needs review" }

export function CountActions({ count, canEdit, canApprove }: { count: Count; canEdit: boolean; canApprove: boolean }) {
  const router = useRouter();
  const [scans, setScans] = useState<CountedScan[]>(() => {
    const outside = new Set(count.scansOutsideSnapshot);
    return count.scannedCodes.map((code) => ({ code, label: outside.has(code) ? "Needs review" : "" }));
  });
  const [reason, setReason] = useState(count.reason);
  const [version, setVersion] = useState(count.version);
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string }>();
  const [busy, setBusy] = useState(false);
  const scansRef = useRef(scans);
  const saving = useRef(false);
  const endpoint = "/api/inventory/counts/" + count.id;
  const counting = count.status === "open" && canEdit;
  const reviewing = count.status === "review";

  function updateScans(next: CountedScan[]) {
    scansRef.current = next;
    setScans(next);
  }

  const scanner = useBarcodeScanner({
    disabled: !counting || busy,
    duplicateMessage: (code) => scansRef.current.some((scan) => scan.code === code) ? `${code} is already in this count.` : undefined,
    async onScan({ code, signal }) {
      setNotice(undefined);
      if (scansRef.current.length >= 2000) throw new Error("This count has 2,000 scans. Submit it before starting another count.");
      const result = await api<CountScanResult>(endpoint + "/scan", { method: "POST", body: { code, version }, signal });
      const label = result.kind === "unexpected" ? "Unexpected" : result.kind === "found" ? "Found" : "";
      updateScans([...scansRef.current, { code: result.code, label }]);
      return { message: result.message, warning: Boolean(label) };
    },
  });
  const actionsDisabled = busy || scanner.pending > 0;

  async function run(action: "save" | "finish" | "cancel" | "approve") {
    if (saving.current || scanner.hasPending()) return;
    saving.current = true;
    setBusy(true);
    setNotice(undefined);
    try {
      if (action === "approve") await api(endpoint + "/approve", { method: "POST" });
      else if (action === "cancel") await api(endpoint, { method: "DELETE" });
      else {
        const codes = scansRef.current.map(({ code }) => code);
        const saved = await api<Count>(endpoint, { method: "PATCH", body: { codes, reason, version, finish: action === "finish" } });
        setVersion(saved.version);
      }
      if (action === "save") setNotice({ kind: "ok", text: "Count progress saved." });
      else router.refresh();
    } catch (err) {
      setNotice({ kind: "err", text: err instanceof Error ? err.message : "Could not update this count" });
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  if (!counting && !reviewing) return null;
  return (
    <section className="panel space-y-4 p-5" aria-label={counting ? "Record scans" : "Review count"}>
      {counting && (
        <>
          <h2 className="display text-xl">Scan pieces ({scans.length})</h2>
          <ScanInput scanner={scanner} label="Add piece" autoFocus />
          {scans.length > 0 && (
            <ul aria-label="Counted pieces" className="flex max-h-40 flex-wrap gap-2 overflow-y-auto">
              {scans.map(({ code, label }) => (
                <li key={code}>
                  <button type="button" aria-label={"Remove " + code} disabled={actionsDisabled}
                    className={"rounded border border-line px-2 py-1 text-xs " + (label ? "bg-gold-wash" : "")}
                    onClick={() => updateScans(scansRef.current.filter((scan) => scan.code !== code))}>
                    <span className="code">{code}</span>{label && <span className="ml-2 font-semibold">{label}</span>} ×
                  </button>
                </li>
              ))}
            </ul>
          )}
          <label className="block text-sm font-semibold">Reason for any differences
            <textarea value={reason} onChange={(event) => setReason(event.target.value)} className="field mt-1 block" rows={2} maxLength={500} />
          </label>
        </>
      )}
      {reviewing && <p className="text-sm text-ink-soft">A manager can approve the missing and found pieces for this location.</p>}
      {notice && <Notice kind={notice.kind}>{notice.text}</Notice>}
      <div className="flex flex-wrap gap-2">
        {counting && <button className="btn btn-ghost" disabled={actionsDisabled} onClick={() => void run("save")}>Save progress</button>}
        {counting && <button className="btn btn-primary" disabled={actionsDisabled} onClick={() => void run("finish")}>Submit count</button>}
        {reviewing && canApprove && <button className="btn btn-primary" disabled={busy} onClick={() => void run("approve")}>Approve adjustment</button>}
        {canEdit && <button className="btn btn-ghost" disabled={actionsDisabled} onClick={() => void run("cancel")}>Cancel count</button>}
      </div>
    </section>
  );
}
