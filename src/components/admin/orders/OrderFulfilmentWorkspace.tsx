"use client";

import { useRef, useState, type FormEvent } from "react";
import { Modal } from "@/components/admin/Modal";
import { ScanInput } from "@/components/admin/ScanInput";
import { Notice } from "@/components/admin/ui";
import { useBarcodeScanner } from "@/components/admin/useBarcodeScanner";
import { api } from "@/lib/http";
import { formatINR } from "@/lib/money";
import { fulfilmentLabel, type FulfilmentOrder, type FulfilmentProgress } from "@/lib/onlineOrders";

const timestamp = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short",
});
const formatTime = (value: string) => timestamp.format(new Date(value));

type Dispatch = { action: "dispatch"; courier: string; tracking: string; notes: string };

function DeliveryAddress({ customer }: { customer: FulfilmentOrder["customer"] }) {
  return (
    <address className="mt-2 break-words text-sm not-italic leading-6">
      <span className="block font-semibold">{customer.name}</span>
      <span className="block whitespace-pre-line">{customer.address}</span>
      <span className="block">{customer.city}, {customer.state} {customer.postalCode}</span>
      <span className="mt-1 block">{customer.phone}</span>
    </address>
  );
}

export function OrderFulfilmentWorkspace({ order, canWork }: { order: FulfilmentOrder; canWork: boolean }) {
  const [progress, setProgress] = useState(order.progress);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [dispatch, setDispatch] = useState<Dispatch | null>(null);
  const pending = useRef(false);
  const endpoint = `/api/orders/${order.id}/fulfilment`;
  const stage = progress.stage;
  const picking = stage === "ready_to_pick" || stage === "picking";
  const active = canWork && !order.cancelled;
  const total = order.lines.reduce((count, line) => count + line.quantity, 0);
  const ready = total > 0 && progress.scannedCodes.length === total;
  const stockIssue = order.lines.some((line) => line.pieces.length !== line.quantity || line.pieces.some((piece) => !piece.availableForPacking));

  const scanner = useBarcodeScanner({
    disabled: !active || !picking || saving || stockIssue,
    duplicateMessage: (code) => progress.scannedCodes.includes(code) ? `${code} is already verified.` : undefined,
    onScan: async ({ code, signal }) => {
      const next = await api<FulfilmentProgress>(endpoint, { method: "PATCH", body: { action: "scan", code }, signal });
      setProgress(next);
      return { message: `${code} verified.` };
    },
  });

  async function save(body: Dispatch | { action: "pack" | "deliver" }) {
    if (pending.current || scanner.hasPending()) return;
    pending.current = true;
    setSaving(true);
    setError("");
    try {
      setProgress(await api<FulfilmentProgress>(endpoint, { method: "PATCH", body }));
      setDispatch(null);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not save the order. Try again.");
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  function reviewDispatch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setError("");
    setDispatch({
      action: "dispatch", courier: String(data.get("courier") ?? "").trim(),
      tracking: String(data.get("tracking") ?? "").trim(), notes: String(data.get("notes") ?? "").trim(),
    });
  }

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-gold-wash/40 px-4 py-3 sm:px-5">
        <div className="min-w-0">
          <p className="code break-all text-sm font-semibold">{order.number}</p>
          <p className="mt-1 text-xs text-ink-soft">
            <time dateTime={order.createdAt}>{formatTime(order.createdAt)}</time>{order.test && " · Test order"}
          </p>
        </div>
        <span role="status" className="rounded-md bg-ink px-3 py-1.5 text-sm font-semibold text-paper">
          {order.cancelled ? "Cancelled" : fulfilmentLabel[stage]}
        </span>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_19rem]">
        <aside className="panel space-y-4 p-5 lg:col-start-2 lg:row-start-1" aria-labelledby="ship-to">
          <div>
            <h2 id="ship-to" className="display text-xl">Ship to</h2>
            <DeliveryAddress customer={order.customer} />
          </div>
          <dl className="space-y-2 border-t border-line pt-3 text-sm">
            <div><dt className="font-semibold">Payment</dt><dd>{order.payment}</dd></div>
            <div className="flex flex-wrap items-baseline justify-between gap-2"><dt>{order.test ? "Test total" : "Order total"}</dt><dd className="font-semibold">{formatINR(order.total)}</dd></div>
          </dl>
        </aside>

        <div className="min-w-0 space-y-4 lg:col-start-1 lg:row-start-1">
          <section aria-labelledby="order-pieces" className="panel overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-4 sm:px-5">
              <h2 id="order-pieces" className="display text-xl">{picking && !order.cancelled ? "Pick list" : "Order items"}</h2>
              {picking && !order.cancelled && (
                <p className="text-sm font-semibold text-ink-soft" aria-live="polite">{progress.scannedCodes.length} of {total} verified</p>
              )}
            </div>
            <ul className="divide-y divide-line">
              {order.lines.map((line) => (
                <li key={line.productId} className="px-4 py-4 sm:px-5">
                  <div className="flex items-center gap-3">
                    {line.photoId && (
                      // eslint-disable-next-line @next/next/no-img-element -- authenticated product image from MongoDB
                      <img src={`/api/uploads/${line.photoId}?size=thumb`} alt="" width={48} height={60} className="h-15 w-12 shrink-0 rounded object-cover" />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold">{line.title}</p>
                      <p className="code text-xs text-ink-soft">{line.sku}</p>
                    </div>
                    <span className="shrink-0 text-sm font-semibold">{line.quantity} {line.quantity === 1 ? "piece" : "pieces"}</span>
                  </div>
                  <ul className="mt-3 space-y-1.5 text-sm" aria-label={`${line.title} barcodes`}>
                    {line.pieces.map((piece) => (
                      <li key={piece.code} className="flex flex-wrap items-center justify-between gap-2 rounded border border-line bg-paper px-3 py-2">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                          <span className="code font-semibold">{piece.code}</span>
                          {picking && !order.cancelled && <span className="text-ink-soft">{piece.bin ? `Bin ${piece.bin}` : "No bin assigned"}</span>}
                        </div>
                        {!order.cancelled && progress.scannedCodes.includes(piece.code) && <span className="rounded bg-leaf-wash px-2 py-0.5 text-xs text-leaf">Verified</span>}
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          </section>

          {error && !dispatch && <Notice kind="err">{error}</Notice>}
          {active && picking && (
            <section className="panel space-y-4 p-5" aria-labelledby="verify-order">
              <h2 id="verify-order" className="display text-xl">Verify pieces</h2>
              {stockIssue ? <Notice kind="warn">Some reserved pieces need a stock check. Ask a manager before packing this order.</Notice> : (
                <>
                  <ScanInput scanner={scanner} inputLabel="Order piece barcode" autoFocus large />
                  <button type="button" className="btn btn-gold" disabled={!ready || saving || scanner.pending > 0}
                    onClick={() => void save({ action: "pack" })}>{saving ? "Saving…" : "Confirm packed"}</button>
                </>
              )}
            </section>
          )}

          {stage === "packed" && !order.cancelled && (
            <section className="panel space-y-4 p-5" aria-labelledby="order-shipment">
              <div>
                <h2 id="order-shipment" className="display text-xl">Record shipment</h2>
                {progress.packedAt && <p className="mt-1 text-sm text-ink-soft">Packed by {progress.packedBy} · {formatTime(progress.packedAt)}</p>}
              </div>
              {active && (stockIssue ? <Notice kind="warn">Some reserved pieces need a stock check before dispatch.</Notice> : (
                <form className="grid gap-3 sm:grid-cols-2" onSubmit={reviewDispatch}>
                  <label className="text-sm font-semibold">Courier<input name="courier" className="field mt-1 w-full" required maxLength={80} /></label>
                  <label className="text-sm font-semibold">Tracking or consignment number<input name="tracking" className="field mt-1 w-full" required maxLength={100} /></label>
                  <label className="text-sm font-semibold sm:col-span-2">Shipping notes (optional)
                    <textarea name="notes" className="field mt-1 w-full" maxLength={500} rows={2} />
                  </label>
                  <div className="sm:col-span-2"><button type="submit" className="btn btn-gold" disabled={saving}>Review dispatch</button></div>
                </form>
              ))}
            </section>
          )}

          {progress.shipment && (
            <section className="panel space-y-3 p-5" aria-labelledby="shipment-details">
              <h2 id="shipment-details" className="display text-xl">Shipment details</h2>
              <dl className="grid gap-3 break-words text-sm sm:grid-cols-2">
                <div><dt className="font-semibold">Courier</dt><dd>{progress.shipment.courier}</dd></div>
                <div><dt className="font-semibold">Tracking number</dt><dd className="code">{progress.shipment.tracking}</dd></div>
                <div><dt className="font-semibold">Dispatched by</dt><dd>{progress.shipment.dispatchedBy}</dd></div>
                <div><dt className="font-semibold">Dispatched at</dt><dd>{formatTime(progress.shipment.dispatchedAt)}</dd></div>
                {progress.shipment.notes && <div className="sm:col-span-2"><dt className="font-semibold">Notes</dt><dd className="whitespace-pre-line">{progress.shipment.notes}</dd></div>}
              </dl>
              {progress.deliveredAt && <p className="text-sm text-leaf">Delivery recorded by {progress.deliveredBy} · {formatTime(progress.deliveredAt)}</p>}
              {active && stage === "dispatched" && <button type="button" className="btn btn-ghost" disabled={saving}
                onClick={() => void save({ action: "deliver" })}>{saving ? "Saving…" : "Mark delivered"}</button>}
            </section>
          )}
        </div>
      </div>

      {dispatch && (
        <Modal title="Confirm dispatch" description={order.test ? "Record a test shipment for this order." : "Confirm once the packed order has been handed to the courier."}
          closeDisabled={saving} onClose={() => { setError(""); setDispatch(null); }}>
          <DeliveryAddress customer={order.customer} />
          <p className="mt-4 break-words text-sm font-semibold">{dispatch.courier} · {dispatch.tracking}</p>
          <p className="mt-1 text-sm text-ink-soft">{total} {total === 1 ? "piece" : "pieces"} from {order.location}</p>
          {error && <div className="mt-3"><Notice kind="err">{error}</Notice></div>}
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <button type="button" className="btn btn-ghost" disabled={saving} onClick={() => { setError(""); setDispatch(null); }}>Go back</button>
            <button type="button" className="btn btn-gold" disabled={saving} onClick={() => void save(dispatch)}>{saving ? "Saving…" : "Confirm dispatch"}</button>
          </div>
        </Modal>
      )}
    </>
  );
}
