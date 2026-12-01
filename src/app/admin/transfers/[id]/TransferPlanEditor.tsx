"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Modal } from "@/components/admin/Modal";
import { Notice } from "@/components/admin/ui";
import { api } from "@/lib/http";
import type { RequestedProduct, TransferView } from "@/server/services/transfers";
import { planLines, plannedPieceCount, ProductsToSend, validProductPlan, type PlannedProduct } from "../ProductsToSend";

export function TransferPlanEditor({ transfer, products, disabled, onOpenChange }: {
  transfer: TransferView;
  products: RequestedProduct[];
  disabled?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<PlannedProduct[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const saving = busy || refreshing;

  function show() {
    setRows(products.flatMap((product) => product.productId ? [{
      product: { id: product.productId, name: product.name, sku: product.sku, category: "", photoId: product.photoId, available: product.available ?? 0 },
      qty: String(product.qty),
    }] : []));
    setError(null);
    setOpen(true);
    onOpenChange?.(true);
  }

  function close() {
    if (saving) return;
    setOpen(false);
    onOpenChange?.(false);
  }

  async function save() {
    if (saving || !transfer.planVersion || !validProductPlan(rows)) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/api/transfers/${transfer.id}/plan`, {
        method: "POST", body: { planVersion: transfer.planVersion, lines: planLines(rows) },
      });
      startRefresh(() => router.refresh());
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not save the transfer plan.");
    } finally {
      setBusy(false);
    }
  }

  const savedQuantities = new Map(products.map((product) => [product.productId, product.qty]));
  const changed = rows.length !== products.length || rows.some((row) => savedQuantities.get(row.product.id) !== Number(row.qty));

  return (
    <>
      <button type="button" className="btn btn-ghost min-h-11" disabled={disabled || open} onClick={show}>Edit plan</button>
      {open && <Modal title="Edit transfer plan" onClose={close} wide>
        <div className="space-y-4">
          <p className="text-sm text-ink-soft">{transfer.from.name} → {transfer.to.name}. Verify the barcodes again after saving changes.</p>
          <ProductsToSend from={transfer.from.id} rows={rows} onChange={setRows} disabled={saving} />
          {error && <Notice kind="err">{error}</Notice>}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
            <p className="text-sm text-ink-soft">{rows.length} {rows.length === 1 ? "design" : "designs"} · {plannedPieceCount(rows)} pieces planned</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn btn-ghost min-h-11" disabled={saving} onClick={close}>Back to transfer</button>
              <button type="button" className="btn btn-gold min-h-11" disabled={saving || !changed || !validProductPlan(rows)}
                onClick={() => void save()}>{saving ? "Saving…" : "Save plan"}</button>
            </div>
          </div>
        </div>
      </Modal>}
    </>
  );
}
