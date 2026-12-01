"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Notice } from "@/components/admin/ui";
import { api } from "@/lib/http";
import type { TransferView } from "@/server/services/transfers";

export interface TransferControls {
  approve: boolean;
  dispatch: boolean;
  receive: boolean;
  cancel: boolean;
}

interface Props {
  transfer: TransferView;
  can: TransferControls;
  stockBlocked?: boolean;
}

export function TransferActions({ transfer, can, stockBlocked }: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const actionRunning = useRef(false);

  async function act(action: string, body = {}) {
    if (actionRunning.current || (action === "approve" && stockBlocked)) return;
    actionRunning.current = true;
    setBusy(true);
    setError(null);
    try {
      await api("/api/transfers/" + transfer.id + "/" + action, { method: "POST", body });
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action failed");
      if (action === "approve") router.refresh();
    } finally {
      actionRunning.current = false;
      setBusy(false);
    }
  }

  const recheck = stockBlocked && (can.approve || can.dispatch);
  if (!can.approve && !can.cancel && !recheck) return null;

  return (
    <section className="panel rise rise-1 space-y-4 p-5" aria-label="Transfer actions">
      {can.approve && (
        <div className="flex flex-wrap items-center justify-between gap-4">
          <p className="text-sm">Check the requested products and stock at the source.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-primary" disabled={busy || stockBlocked} onClick={() => void act("approve")}>Approve request</button>
            <button type="button" className="btn btn-ghost" disabled={busy}
              onClick={() => window.confirm("Reject this stock request?") && void act("reject")}>Reject request</button>
          </div>
        </div>
      )}
      {(recheck || can.cancel) && (
        <div className="flex flex-wrap items-center gap-3">
          {recheck && <button type="button" className="btn btn-ghost" disabled={busy}
            onClick={() => { setError(null); router.refresh(); }}>Recheck stock</button>}
          {can.cancel && <button type="button" className="min-h-11 px-2 text-sm font-semibold text-madder hover:underline" disabled={busy}
            onClick={() => window.confirm("Cancel this transfer?") && void act("cancel")}>Cancel transfer</button>}
        </div>
      )}
      {error && <Notice kind="err">{error}</Notice>}
    </section>
  );
}
