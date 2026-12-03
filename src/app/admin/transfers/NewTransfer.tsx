"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Notice } from "@/components/admin/ui";
import { api } from "@/lib/http";
import {
  describeTransferReason, reasonsFor, TRANSFER_REASON_DETAIL_MAX, TRANSFER_REASONS, transferReasonLabel, type TransferReason,
} from "@/lib/transferReasons";
import { MAX_TRANSFER_PIECES } from "@/lib/transferKind";
import type { LocationOption } from "@/server/services/myLocations";
import type { TransferProduct, TransferView } from "@/server/services/transfers";
import { planLines, plannedPieceCount, ProductsToSend, validProductPlan, type PlannedProduct } from "./ProductsToSend";
import { newRequestLine, RequestProductPicker, RequestQuantity, requestQuantityError, type RequestLine } from "./RequestProducts";

type Mode = "request" | "direct";
type SubmitMethod = "request" | "planned" | "scan";
interface Props {
  mine: LocationOption[];
  all: LocationOption[];
  initialMode?: Mode;
  locationId?: string;
  allowRequest: boolean;
  allowSend: boolean;
  canDispatch: boolean;
}

export function NewTransfer({ mine, all, initialMode, locationId, allowRequest, allowSend, canDispatch }: Props) {
  const router = useRouter();
  const modes: Mode[] = [...(allowRequest ? ["request" as const] : []), ...(allowSend ? ["direct" as const] : [])];
  const [mode, setMode] = useState<Mode>(initialMode && modes.includes(initialMode) ? initialMode : modes[0]);
  const [from, setFrom] = useState(mode === "direct" ? locationId ?? "" : "");
  const [to, setTo] = useState(locationId ?? "");
  const [lines, setLines] = useState<RequestLine[]>([newRequestLine(0)]);
  const [plan, setPlan] = useState<PlannedProduct[]>([]);
  const nextLine = useRef(1);
  const [note, setNote] = useState("");
  const [reason, setReason] = useState<TransferReason | "">("");
  const [reasonDetail, setReasonDetail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [checkAttempt, setCheckAttempt] = useState(0);
  const [stockFailure, setStockFailure] = useState<{ query: string; attempt: number; message: string } | null>(null);

  const fromOptions = mode === "request" ? all.filter((location) => location.type === "godown") : mine;
  const source = fromOptions.find((location) => location.id === from) ?? fromOptions[0];
  const sourceId = source?.id ?? "";
  // Website orders use Godown 2 stock directly.
  const destinations = mode === "request"
    ? mine.filter((location) => location.type === "store")
    : all.filter((location) => location.code !== "WEB");
  const toOptions = destinations.filter((location) => location.id !== sourceId);
  const destination = toOptions.find((location) => location.id === to) ?? (mode === "request" && toOptions.length === 1 ? toOptions[0] : undefined);
  const destinationId = destination?.id ?? "";
  const reasonDestinations = destination ? [destination] : toOptions;
  const allowedReasons = new Set(mode === "direct" ? reasonDestinations.flatMap((location) => reasonsFor(source?.type, location.type)) : []);
  const reasons = TRANSFER_REASONS.filter((choice) => allowedReasons.has(choice));
  // A reason that no longer fits the chosen locations is dropped rather than sent.
  const reasonKey = reason && reasons.includes(reason) ? reason : "";
  const reasonHint = !destination ? "Choose either field first. The destination determines which reasons apply."
    : reasonKey ? "" : `Choose a transfer reason for ${destination.name}.`;
  const requestRoute = sourceId && destinationId ? sourceId + ":" + destinationId : "";
  const selectedIds = new Set(lines.flatMap(({ product }) => product ? [product.id] : []));
  const staleIds = lines.flatMap(({ product, stockFor }) => product && stockFor !== requestRoute ? [product.id] : []);
  const checkQuery = mode === "request" && requestRoute && staleIds.length
    ? new URLSearchParams({ from: sourceId, to: destinationId, ids: staleIds.join(",") }).toString() : "";
  const stockError = stockFailure?.query === checkQuery && stockFailure.attempt === checkAttempt ? stockFailure.message : null;
  const lineTotal = lines.reduce((total, line) => {
    const qty = Number(line.qty);
    return total + (line.product && Number.isSafeInteger(qty) && qty > 0 ? qty : 0);
  }, 0);
  const ready = mode === "direct"
    ? !!reasonKey && (reasonKey !== "other" || !!reasonDetail.trim())
    : lineTotal <= MAX_TRANSFER_PIECES && !!requestRoute
      && lines.every((line) => line.product && line.stockFor === requestRoute && !requestQuantityError(line, source?.name ?? "the godown"));

  useEffect(() => {
    if (!checkQuery) return;
    const controller = new AbortController();
    void api<TransferProduct[]>("/api/transfers/products?" + checkQuery, { signal: controller.signal }).then((products) => {
      if (controller.signal.aborted) return;
      setStockFailure(null);
      const byId = new Map(products.map((product) => [product.id, product]));
      setLines((previous) => previous.map((line) => line.product && line.stockFor !== requestRoute
        ? { ...line, product: byId.get(line.product.id) ?? { ...line.product, available: 0 }, stockFor: requestRoute }
        : line));
    }).catch((cause) => {
      if (!controller.signal.aborted) setStockFailure({
        query: checkQuery, attempt: checkAttempt, message: cause instanceof Error ? cause.message : "Could not check source stock.",
      });
    });
    return () => controller.abort();
  }, [checkQuery, requestRoute, checkAttempt]);

  function selectProduct(id: number, product: TransferProduct | null) {
    setLines((previous) => {
      if (product && previous.some((line) => line.id !== id && line.product?.id === product.id)) return previous;
      return previous.map((line) => line.id === id ? { ...line, product, qty: "1", stockFor: requestRoute } : line);
    });
  }

  function changeSource(id: string) {
    setFrom(id);
    setLines((old) => old.map((line) => ({ ...line, stockFor: "" })));
    setPlan([]);
    setError(null);
  }

  function changeDestination(id: string) {
    setTo(id);
    setError(null);
    const nextDestination = toOptions.find((location) => location.id === id);
    if (mode === "direct" && reason && !reasonsFor(source?.type, nextDestination?.type).includes(reason)) {
      setReason("");
      setReasonDetail("");
    }
  }

  async function submit(method: SubmitMethod) {
    const direct = method !== "request";
    const planned = method === "planned";
    if (busy || !sourceId || !destinationId || !ready) return;
    if ((planned && !validProductPlan(plan)) || (method === "scan" && plan.length > 0)) return;
    setBusy(true);
    setError(null);
    try {
      const transfer = await api<TransferView>("/api/transfers", {
        method: "POST",
        body: {
          fromLocationId: sourceId,
          toLocationId: destinationId,
          note,
          direct,
          ...(direct ? { planned, reason: reasonKey, reasonDetail: reasonKey === "other" ? reasonDetail : "" } : {}),
          lines: direct ? (planned ? planLines(plan) : []) : lines.map(({ product, qty }) => ({
            productId: product?.id, sku: product?.sku, qty: Number(qty),
          })),
        },
      });
      router.push("/admin/transfers/" + transfer.id);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not create transfer.");
      if (!direct) setLines((previous) => previous.map((line) => ({ ...line, stockFor: "" })));
      setBusy(false);
    }
  }

  return (
    <section className="panel rise rise-1 p-6">
      <div className="mb-5 inline-flex rounded-md border border-line-strong p-0.5" role="tablist" aria-label="Transfer method">
        {modes.map((method) => (
          <button key={method} type="button" role="tab" aria-selected={mode === method} disabled={busy}
            onClick={() => { if (method !== mode) { setMode(method); changeSource(method === "direct" ? locationId ?? "" : ""); } }}
            className={"rounded px-4 py-1.5 text-sm font-semibold " + (mode === method ? "bg-ink text-paper" : "text-ink-soft")}>
            {method === "request" ? "Request stock" : "Send stock directly"}
          </button>
        ))}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="t-from">{mode === "request" ? "Request from (godown)" : "Send from"}</label>
          {fromOptions.length === 1 ? (
            // Only one location to send from: show it, don't make anyone pick it.
            <output id="t-from" className="field block bg-paper/60">{fromOptions[0].code} · {fromOptions[0].name}</output>
          ) : (
            <select id="t-from" className="field" value={sourceId} onChange={(event) => changeSource(event.target.value)} disabled={busy}>
              {fromOptions.map((location) => <option key={location.id} value={location.id}>{location.code} · {location.name}</option>)}
            </select>
          )}
        </div>
        <div>
          <label className="label" htmlFor="t-to">{mode === "request" ? "Deliver to (your store)" : "Destination — applies to all pieces"}</label>
          <select id="t-to" className="field" value={destinationId} onChange={(event) => changeDestination(event.target.value)} disabled={busy || !toOptions.length}>
            <option value="" disabled>{toOptions.length ? "Select destination" : "No available destinations"}</option>
            {toOptions.map((location) => <option key={location.id} value={location.id}>{location.code} · {location.name}</option>)}
          </select>
        </div>
      </div>
      {mode === "request" && (
        <div className="mt-5 space-y-3">
          {lines.map((line) => {
            const checked = !!requestRoute && line.stockFor === requestRoute;
            const sourceName = source?.name ?? "the godown";
            const quantityError = checked ? requestQuantityError(line, sourceName) : null;
            return (
              <div key={line.id} className="grid items-start gap-3 rounded-md border border-line p-3 sm:grid-cols-[minmax(0,1fr)_11rem_auto]">
                <RequestProductPicker line={line} from={sourceId} to={destinationId} source={sourceName} selectedIds={selectedIds}
                  checked={checked} disabled={busy} onSelect={(product) => selectProduct(line.id, product)} />
                <RequestQuantity line={line} checked={checked} disabled={busy} error={quantityError}
                  onChange={(qty) => setLines((previous) => previous.map((row) => row.id === line.id ? { ...row, qty } : row))} />
                {lines.length > 1 && <button type="button" className="btn btn-ghost justify-self-start sm:mt-5" aria-label="Remove line" disabled={busy}
                  onClick={() => setLines((old) => old.filter((row) => row.id !== line.id))}>×</button>}
                {quantityError && <p id={`transfer-qty-${line.id}-error`} role="alert" className="col-span-full text-sm font-semibold text-madder">{quantityError}</p>}
              </div>
            );
          })}
          <button type="button" className="text-sm font-semibold text-gold hover:underline" disabled={busy || lines.length >= 100}
            onClick={() => {
              const id = nextLine.current++;
              setLines((old) => [...old, newRequestLine(id)]);
            }}>+ Add product</button>
          {lineTotal > MAX_TRANSFER_PIECES && <Notice kind="err">A request can contain up to {MAX_TRANSFER_PIECES} pieces.</Notice>}
          {stockError && <div className="space-y-2">
            <Notice kind="err">{stockError}</Notice>
            <button type="button" className="btn btn-ghost" onClick={() => setCheckAttempt((attempt) => attempt + 1)}>Check stock again</button>
          </div>}
        </div>
      )}
      {mode === "direct" && (
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="t-reason">Transfer reason</label>
            <select id="t-reason" className="field" value={reasonKey} disabled={busy || !reasons.length} aria-describedby={reasonHint ? "t-reason-hint" : undefined}
              onChange={(event) => setReason(event.target.value as TransferReason)}>
              <option value="" disabled>Select reason</option>
              {reasons.map((key) => <option key={key} value={key}>{transferReasonLabel(key)}</option>)}
            </select>
            {reasonHint && <p className="mt-1.5 text-xs text-ink-soft" id="t-reason-hint">{reasonHint}</p>}
          </div>
          {reasonKey === "other" && (
            <div>
              <label className="label" htmlFor="t-reason-detail">Specify reason</label>
              <input id="t-reason-detail" className="field" value={reasonDetail} maxLength={TRANSFER_REASON_DETAIL_MAX} required autoFocus disabled={busy}
                onChange={(event) => setReasonDetail(event.target.value)} placeholder="e.g. Pieces for a customer trial at Shop 2" />
            </div>
          )}
        </div>
      )}
      {mode === "direct" && (
        <div className="mt-5 border-t border-line pt-4">
          <ProductsToSend key={sourceId} from={sourceId} rows={plan} onChange={setPlan} disabled={busy} />
        </div>
      )}
      <div className="mt-4">
        <label className="label" htmlFor="t-note">Additional notes (optional)</label>
        <input id="t-note" className="field" value={note} maxLength={500} disabled={busy} onChange={(event) => setNote(event.target.value)}
          placeholder={mode === "direct" ? "Only if the receiving team needs to know more" : "Needed before the weekend sale"} />
      </div>
      {error && <div className="mt-4"><Notice kind="err">{error}</Notice></div>}
      <div className="mt-5 flex flex-wrap items-center justify-end gap-3">
        {mode === "request" && source && (
          <div className="mr-auto text-sm" aria-live="polite" data-testid="transfer-summary">
            <p className="font-semibold">{source.name} → {destination?.name ?? "Choose destination"}</p>
            <p className="text-ink-soft">{selectedIds.size} {selectedIds.size === 1 ? "design" : "designs"} · {lineTotal} {lineTotal === 1 ? "piece" : "pieces"} requested</p>
          </div>
        )}
        {mode === "direct" && source && (
          <div className="mr-auto text-sm" aria-live="polite" data-testid="transfer-summary">
            <p><span className="code font-semibold">{source.code}</span> {source.name} →{" "}
              {destination ? <><span className="code font-semibold">{destination.code}</span> {destination.name}</> : "Choose destination"}
              <span className="text-ink-soft"> · {reasonKey ? describeTransferReason(reasonKey, reasonDetail) : "Choose reason"}</span>
            </p>
            <p className="text-ink-soft">{plan.length} {plan.length === 1 ? "design" : "designs"} · {plannedPieceCount(plan)} pieces planned</p>
          </div>
        )}
        {mode === "request" ? (
          <button type="button" className="btn btn-gold" disabled={busy || !sourceId || !destinationId || !ready} onClick={() => void submit("request")}>
            {busy ? "Saving…" : "Send request"}
          </button>
        ) : (
          <div className="flex flex-wrap justify-end gap-2">
            {!plan.length && <button type="button" className="btn btn-ghost min-h-11" disabled={busy || !sourceId || !destinationId || !ready} onClick={() => void submit("scan")}>
              {canDispatch ? "Scan pieces directly" : "Create scan-only transfer"}
            </button>}
            <button type="button" className="btn btn-gold min-h-11" disabled={busy || !sourceId || !destinationId || !ready || !validProductPlan(plan)}
              onClick={() => void submit("planned")}>{busy ? "Saving…" : canDispatch ? "Continue to barcode verification" : "Create planned transfer"}</button>
          </div>
        )}
      </div>
    </section>
  );
}
