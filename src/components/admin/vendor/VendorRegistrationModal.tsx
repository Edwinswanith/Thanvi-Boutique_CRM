"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Modal } from "@/components/admin/Modal";
import { Notice } from "@/components/admin/ui";
import { api } from "@/lib/http";
import type { VendorOption, VendorRegistrationResult, VendorView } from "@/server/services/vendors";

interface Props {
  onClose: () => void;
  onCreated: (vendor: VendorView) => void;
  onSelectExisting?: (vendor: VendorOption) => void;
}

export function VendorRegistrationModal({ onClose, onCreated, onSelectExisting }: Props) {
  const id = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const matchHeading = useRef<HTMLHeadingElement>(null);
  const submitting = useRef(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [review, setReview] = useState<Extract<VendorRegistrationResult, { status: "review" }> | null>(null);

  useEffect(() => { if (review) matchHeading.current?.focus(); }, [review]);

  async function save(form: HTMLFormElement, reviewedVendorIds: string[] = []) {
    if (submitting.current) return;
    submitting.current = true;
    const fields = Object.fromEntries(new FormData(form));
    setSaving(true);
    setError(null);
    try {
      const result = await api<VendorRegistrationResult>("/api/vendors/registration", {
        method: "POST", body: { ...fields, reviewedVendorIds },
      });
      if (result.status === "created") onCreated(result.vendor);
      else setReview(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the vendor. Please try again.");
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void save(event.currentTarget);
  }

  return (
    <Modal title="Add new vendor" description="Register a new supplier for receiving stock." onClose={onClose} closeDisabled={saving}>
      <form ref={formRef} onSubmit={submit} aria-busy={saving} className="space-y-4"
        onInput={() => { setReview(null); setError(null); }}>
        <fieldset disabled={saving} className="min-w-0 space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="label" htmlFor={`${id}-name`}>Vendor / business name <span className="normal-case">(required)</span></label>
              <input className="field" id={`${id}-name`} name="name" required minLength={2} maxLength={120} autoComplete="section-vendor organization" />
            </div>
            <div>
              <label className="label" htmlFor={`${id}-contact`}>Contact person</label>
              <input className="field" id={`${id}-contact`} name="contactName" maxLength={80} autoComplete="section-vendor name" />
            </div>
            <div>
              <label className="label" htmlFor={`${id}-phone`}>Mobile number with country code</label>
              <input className="field" id={`${id}-phone`} name="phone" type="tel" placeholder="+91 98765 43210" maxLength={32} autoComplete="section-vendor tel" />
            </div>
            <div className="sm:col-span-2">
              <label className="label" htmlFor={`${id}-email`}>Email address</label>
              <input className="field" id={`${id}-email`} name="email" type="email" autoComplete="section-vendor email" />
            </div>
          </div>

          <details className="rounded-md border border-line bg-paper p-3">
            <summary className="cursor-pointer text-sm font-semibold">Additional business details</summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
              <div>
                <label className="label" htmlFor={`${id}-gstin`}>GSTIN <span className="normal-case">(if applicable)</span></label>
                <input className="field code uppercase" id={`${id}-gstin`} name="gstin" maxLength={15} autoCapitalize="characters" spellCheck={false} />
              </div>
              <div>
                <label className="label" htmlFor={`${id}-address`}>Business address</label>
                <textarea className="field" id={`${id}-address`} name="address" rows={2} maxLength={300} autoComplete="section-vendor street-address" />
              </div>
            </div>
          </details>
        </fieldset>

        {error && <Notice kind="err">{error}</Notice>}
        {review && (
          <section className="space-y-2 rounded-md border border-gold/40 bg-gold-wash p-3" aria-labelledby={`${id}-matches`}>
            <h3 ref={matchHeading} tabIndex={-1} id={`${id}-matches`} className="text-sm font-semibold">Possible matching vendors</h3>
            <p className="text-sm text-ink-soft">
              {review.canCreateSeparate ? "Check these records before adding another vendor." : "This GSTIN is already registered. Use the existing vendor or check the number you entered."}
            </p>
            <ul className="max-h-48 space-y-2 overflow-y-auto">
              {review.matches.map((vendor) => (
                <li key={vendor.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line bg-card p-2.5">
                  <div className="min-w-0 break-words">
                    <p id={`${id}-${vendor.id}`} className="text-sm font-semibold">{vendor.name} <span className="code text-xs text-gold">{vendor.code}</span></p>
                    <p className="text-xs text-ink-soft">{vendor.reasons.join(" · ")}{!vendor.active && " · Inactive"}</p>
                  </div>
                  {vendor.active && onSelectExisting && (
                    <button type="button" className="btn btn-ghost shrink-0" disabled={saving}
                      aria-describedby={`${id}-${vendor.id}`} onClick={() => onSelectExisting(vendor)}>Use this vendor</button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        <p className="text-sm text-ink-soft">A vendor ID is assigned automatically when you save.</p>
        <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-4">
          <button type="button" className="btn btn-ghost min-h-11" disabled={saving} onClick={onClose}>Cancel</button>
          {review ? review.canCreateSeparate && (
            <button type="button" className="btn btn-gold min-h-11" disabled={saving} onClick={() => {
              const form = formRef.current;
              if (form?.reportValidity()) void save(form, review.matches.map(({ id }) => id));
            }}>{saving ? "Saving…" : "Save as separate vendor"}</button>
          ) : (
            <button type="submit" className="btn btn-gold min-h-11" disabled={saving}>{saving ? "Saving…" : "Save vendor"}</button>
          )}
        </div>
      </form>
    </Modal>
  );
}
