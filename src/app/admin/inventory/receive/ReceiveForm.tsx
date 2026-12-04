"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ScanInput } from "@/components/admin/ScanInput";
import { Notice } from "@/components/admin/ui";
import { useBarcodeScanner } from "@/components/admin/useBarcodeScanner";
import { VendorRegistrationModal } from "@/components/admin/vendor/VendorRegistrationModal";
import { api } from "@/lib/http";
import { labelBatches } from "@/lib/receiptLabels";
import type { ItemView } from "@/server/services/items";
import type { ReceiptSummary } from "@/server/services/receipts";
import type { ReceiptResult } from "@/server/services/receiving";
import type { LocationOption } from "@/server/services/myLocations";
import type { VendorOption } from "@/server/services/vendors";
import { PhotoPicker } from "./PhotoPicker";
import { ReceiptPanel } from "./ReceiptPanel";
import { ReceiptNumbering, numberingDraft, receivingNumberingInput, type ReceivingOptions } from "./ReceiptNumbering";

interface Props {
  vendors: VendorOption[];
  locations: LocationOption[];
  initialLocationId: string;
  canAddVendor: boolean;
  showCost: boolean;
  canViewProducts: boolean;
  /** Receipt named in ?receipt=, read from the saved records. */
  initialReceipt: ReceiptSummary | null;
  numbering: ReceivingOptions;
}

function setReceiptParam(ref: string | null) {
  const url = new URL(window.location.href);
  if (ref) url.searchParams.set("receipt", ref);
  else url.searchParams.delete("receipt");
  window.history.replaceState(window.history.state, "", url);
}

const CATEGORIES = ["Silk saree", "Cotton saree", "Fancy saree", "Designer saree", "Blouse", "Readymade", "Dress material", "Accessories"];

export function ReceiveForm({ vendors: initialVendors, locations, initialLocationId, canAddVendor, showCost, canViewProducts, initialReceipt, numbering }: Props) {
  const [vendors, setVendors] = useState(initialVendors);
  const [vendorId, setVendorId] = useState(initialVendors[0]?.id ?? "");
  const [addingVendor, setAddingVendor] = useState(false);
  const [vendorNotice, setVendorNotice] = useState<string | null>(null);
  const [locationId, setLocationId] = useState(initialLocationId);
  const [bins, setBins] = useState<{ id: string; code: string }[]>([]);
  const [photoIds, setPhotoIds] = useState<string[]>([]);
  const [photoUploading, setPhotoUploading] = useState(false);
  const [existing, setExisting] = useState(false);
  const [existingSku, setExistingSku] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [draft, setDraft] = useState(() => numberingDraft(numbering));
  const [result, setResult] = useState<ReceiptResult | null>(null);
  const [receipt, setReceipt] = useState<ReceiptSummary | null>(initialReceipt);
  const activeReceipt = useRef<string | null>(initialReceipt?.receiptRef ?? null);
  const formRef = useRef<HTMLFormElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const scanner = useBarcodeScanner({
    disabled: !existing || busy || addingVendor,
    async onScan({ code, signal }) {
      const { item } = await api<{ item: ItemView }>(`/api/items/${encodeURIComponent(code)}?history=0`, { signal });
      if (!item.name) throw new Error(`Product details are unavailable for ${code}.`);
      setExistingSku(item.sku);
      return { message: `${item.sku} selected for restock.` };
    },
  });
  useEffect(() => setReady(true), []);

  useEffect(() => {
    if (!locationId) return;
    const controller = new AbortController();
    api<{ id: string; code: string }[]>(`/api/bins?locationId=${locationId}`, { signal: controller.signal })
      .then((options) => { if (!controller.signal.aborted) setBins(options); })
      .catch(() => { if (!controller.signal.aborted) setBins([]); });
    return () => controller.abort();
  }, [locationId]);

  function chooseVendor({ id, code, name }: VendorOption, created: boolean) {
    setVendors((current) => [...current.filter((vendor) => vendor.id !== id), { id, code, name }]
      .sort((a, b) => a.name.localeCompare(b.name)));
    setVendorId(id);
    setVendorNotice(created ? `${name} registered. Vendor ID ${code}.` : `Selected ${name} (${code}).`);
    setAddingVendor(false);
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || photoUploading || scanner.hasPending()) return;
    const form = e.currentTarget;
    const f = new FormData(form);
    const num = (k: string) => (f.get(k) === "" || f.get(k) === null ? null : Number(f.get(k)));
    setBusy(true);
    setError(null);
    try {
      const res = await api<ReceiptResult>("/api/inventory/receive", {
        method: "POST",
        body: {
          vendorId, locationId, binId: f.get("binId") || null,
          costPrice: showCost ? num("costPrice") : null, quantity: num("quantity"), description: f.get("description"),
          numbering: receivingNumberingInput(draft, existing, numbering.piece), supplierReference: draft.supplierReference,
          ...(existing ? { existingSku: f.get("existingSku") } : {
            photoIds, name: f.get("name"), category: f.get("category"), hsn: f.get("hsn"),
            mrp: num("mrp"), color: f.get("color"), fabric: f.get("fabric"),
          }),
        },
      });
      activeReceipt.current = res.receiptRef;
      setResult(res);
      setReceipt(null);
      setReceiptParam(res.receiptRef);
      // Read the saved receipt back so the panel shows what was registered, not the cleared form.
      api<ReceiptSummary>(`/api/inventory/receipts/${encodeURIComponent(res.receiptRef)}`)
        .then((saved) => {
          if (activeReceipt.current === res.receiptRef && saved.receiptRef === res.receiptRef) setReceipt(saved);
        })
        .catch(() => undefined)
        .finally(() => requestAnimationFrame(() => {
          if (activeReceipt.current !== res.receiptRef) return;
          panelRef.current?.focus({ preventScroll: true });
          if (window.matchMedia("(max-width: 1023px)").matches) panelRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
        }));
      setPhotoIds([]);
      setExistingSku("");
      setDraft(numberingDraft(numbering, existing));
      setQuantity("1");
      scanner.reset();
      form.reset();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not receive stock");
    } finally {
      setBusy(false);
    }
  }

  function receiveAnother() {
    activeReceipt.current = null;
    setReceipt(null);
    setResult(null);
    setError(null);
    setReceiptParam(null);
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    formRef.current?.querySelector<HTMLElement>("select, input")?.focus({ preventScroll: true });
  }

  const stockHref = receipt ? (canViewProducts ? `/admin/inventory/products?q=${encodeURIComponent(receipt.product.sku)}`
    : `/admin/inventory/items/${encodeURIComponent(receipt.codes[0] ?? "")}`) : "";

  if (!locations.length) return <Notice kind="warn">You are not assigned to any godown or store. Ask the Super Admin to add one.</Notice>;

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
      <form ref={formRef} method="post" action="/admin/inventory/receive" onSubmit={submit} className="panel rise rise-1 scroll-mt-6 space-y-5 p-6">
        <div>
          <label className="label" htmlFor="receipt-product-type">Product type</label>
          <select id="receipt-product-type" className="field" value={existing ? "existing" : "new"} onChange={(e) => {
            if (scanner.hasPending()) return;
            const restock = e.target.value === "existing";
            setExisting(restock);
            setDraft(numberingDraft(numbering, restock));
            setExistingSku("");
            scanner.reset();
          }} disabled={busy || photoUploading || scanner.pending > 0}>
            <option value="new">New product</option>
            <option value="existing">Restock existing SKU</option>
          </select>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="r-vendor">Vendor</label>
            <div className="flex gap-2">
              <select id="r-vendor" className="field min-w-0" value={vendorId} onChange={(e) => {
                setVendorId(e.target.value);
                setVendorNotice(null);
              }} required>
                {!vendors.length && <option value="">Add a vendor first</option>}
                {vendors.map((v) => <option key={v.id} value={v.id}>{v.code} · {v.name}</option>)}
              </select>
              {canAddVendor && <button type="button" className="btn btn-ghost shrink-0" onClick={() => setAddingVendor(true)}
                disabled={busy} aria-label="Add vendor" aria-haspopup="dialog">+</button>}
            </div>
            {vendorNotice && <div className="mt-2"><Notice kind="ok">{vendorNotice}</Notice></div>}
          </div>
          <div>
            <label className="label" htmlFor="r-loc">Receive at</label>
            <select id="r-loc" className="field" value={locationId} onChange={(e) => {
              setBins([]);
              setLocationId(e.target.value);
            }}>
              {locations.map((l) => <option key={l.id} value={l.id}>{l.code} · {l.name}</option>)}
            </select>
          </div>
        </div>

        {!existing && <PhotoPicker photoIds={photoIds} onChange={setPhotoIds} uploading={photoUploading} onUploadingChange={setPhotoUploading} disabled={busy} />}

        <div className="grid gap-4 sm:grid-cols-2">
          {existing ? <Field id="existingSku" label="Existing product SKU" placeholder="TB1000" required maxLength={40} mono
            value={existingSku} readOnly={scanner.pending > 0} onChange={(event) => setExistingSku(event.target.value)} /> : <>
          <Field id="name" label="Product name" placeholder="Kanchipuram silk, temple border" required />
          <div>
            <label className="label" htmlFor="r-category">Category</label>
            <input id="r-category" name="category" list="categories" className="field" required minLength={2} />
            <datalist id="categories">{CATEGORIES.map((c) => <option key={c} value={c} />)}</datalist>
          </div>
          <Field id="hsn" label="HSN code" placeholder="5007" required pattern="\d{4,8}" mono />
          <Field id="mrp" label="MRP per piece (₹)" type="number" min={1} step="0.01" required mono />
          <Field id="color" label="Colour" />
          <Field id="fabric" label="Fabric" />
          </>}
          <Field id="quantity" label="Pieces received" type="number" min={1} max={500} value={quantity} onChange={event => setQuantity(event.target.value)} required mono />
          {showCost && <Field id="costPrice" label="Purchase price (₹) — confidential" type="number" min={0} step="0.01" mono />}
        </div>
        {existing && <details className="rounded-md border border-line p-3">
          <summary className="cursor-pointer text-sm font-semibold">Fill SKU from an existing piece tag</summary>
          <div className="mt-3"><ScanInput scanner={scanner} label="Find SKU" inputLabel="Existing piece barcode" /></div>
        </details>}
        <ReceiptNumbering key={`${existing}:${result?.receiptRef ?? "new"}`} options={numbering} draft={draft} setDraft={setDraft}
          locationId={locationId} quantity={Number(quantity)} existing={existing} existingSku={existingSku} disabled={busy} />
        <div>
          <label className="label" htmlFor="r-bin">Put away into bin</label>
          <select id="r-bin" name="binId" className="field code">
            <option value="">— Not shelved yet —</option>
            {bins.map((b) => <option key={b.id} value={b.id}>{b.code}</option>)}
          </select>
          {!bins.length && <p className="mt-1 text-xs text-ink-soft">No bins here yet. <Link className="underline" href="/admin/inventory/storage">Set up racks & shelves</Link>.</p>}
        </div>
        <div>
          <label className="label" htmlFor="r-description">Notes</label>
          <textarea id="r-description" name="description" rows={2} className="field" />
        </div>
        {error && <Notice kind="err">{error}</Notice>}
        <button type="submit" className="btn btn-gold w-full py-3" disabled={busy || photoUploading || !ready || !vendorId || scanner.pending > 0 || (draft.method === "manual" && draft.codes.length !== Number(quantity))}>{busy ? "Receiving…" : draft.method === "manual" ? "Receive with these barcodes" : "Receive & generate codes"}</button>
      </form>

      <aside className={"rise rise-2 scroll-mt-6 " + (receipt || result ? "order-first lg:order-none" : "")}>
        {receipt ? (
          <ReceiptPanel ref={panelRef} receipt={receipt} stockHref={stockHref} onReceiveAnother={receiveAnother} />
        ) : result ? (
          <div ref={panelRef} tabIndex={-1} className="panel space-y-3 p-5 outline-none" data-testid="receipt-panel">
            <p className="font-semibold" role="status">Stock received · <span className="code">{result.receiptRef}</span></p>
            <p className="text-sm text-ink-soft">SKU <span className="code">{result.sku}</span> · {result.codes.length} piece(s). <Link className="underline" href={`/admin/inventory/receipts/${encodeURIComponent(result.receiptRef)}`}>Open receipt details</Link></p>
            {labelBatches(result.codes).map((batch) => (
              <Link key={batch.href} className="btn btn-primary min-h-11 w-full" href={batch.href} target="_blank">{batch.label}</Link>
            ))}
            <button type="button" className="min-h-11 w-full text-sm text-ink-soft hover:underline" onClick={receiveAnother}>Receive another product</button>
          </div>
        ) : (
          <div className="rounded-lg border border-dashed border-line-strong p-5 text-sm text-ink-soft">
            After receiving, the product, the receipt number and each new piece&apos;s code (e.g. <span className="code">TB1000-001</span>) appear here, ready to print as Code 39 labels.
          </div>
        )}
      </aside>
      {addingVendor && <VendorRegistrationModal onClose={() => setAddingVendor(false)}
        onCreated={(vendor) => chooseVendor(vendor, true)} onSelectExisting={(vendor) => chooseVendor(vendor, false)} />}
    </div>
  );
}

interface FieldProps extends React.InputHTMLAttributes<HTMLInputElement> {
  id: string;
  label: string;
  mono?: boolean;
}

function Field({ id, label, mono, ...rest }: FieldProps) {
  return (
    <div>
      <label className="label" htmlFor={`r-${id}`}>{label}</label>
      <input id={`r-${id}`} name={id} className={`field ${mono ? "code" : ""}`} {...rest} />
    </div>
  );
}
