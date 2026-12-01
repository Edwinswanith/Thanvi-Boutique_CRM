"use client";

import { useState } from "react";
import Link from "next/link";
import { VendorRegistrationModal } from "@/components/admin/vendor/VendorRegistrationModal";
import type { VendorView } from "@/server/services/vendors";

export function VendorsManager({ initial, canCreate, showBills }: { initial: VendorView[]; canCreate: boolean; showBills: boolean }) {
  const [vendors, setVendors] = useState(initial);
  const [open, setOpen] = useState(false);

  return (
    <div className="rise rise-1">
      {canCreate && <div className="mb-4 flex justify-end"><button type="button" className="btn btn-gold" aria-haspopup="dialog" onClick={() => setOpen(true)}>+ Add vendor</button></div>}
      <div className="panel overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line-strong text-left text-[11px] uppercase tracking-wider text-ink-soft">
              <th className="px-5 py-3 font-semibold">ID</th><th className="px-3 py-3 font-semibold">Vendor</th>
              <th className="px-3 py-3 font-semibold">Contact</th><th className="px-5 py-3 font-semibold">GSTIN</th>
              {showBills && <th className="px-3 py-3 font-semibold">Bills</th>}
            </tr>
          </thead>
          <tbody>
            {vendors.map((v) => (
              <tr key={v.id} className="border-b border-line/70 last:border-0">
                <td className="code px-5 py-3 text-gold">{v.code}</td>
                <td className="px-3 py-3 font-semibold">{v.name}</td>
                <td className="px-3 py-3 text-ink-soft">{[v.contactName, v.phone].filter(Boolean).join(" · ") || "—"}</td>
                <td className="code px-5 py-3">{v.gstin || "—"}</td>
                {showBills && <td className="px-3 py-3"><Link className="underline" href={`/admin/payables?status=all&vendor=${v.id}`}>View bills</Link></td>}
              </tr>
            ))}
            {!vendors.length && <tr><td colSpan={showBills ? 5 : 4} className="px-5 py-10 text-center text-ink-soft">No vendors yet.</td></tr>}
          </tbody>
        </table>
      </div>
      {open && (
        <VendorRegistrationModal onClose={() => setOpen(false)} onCreated={(vendor) => {
          setVendors((prev) => [...prev, vendor].sort((a, b) => a.name.localeCompare(b.name)));
          setOpen(false);
        }} />
      )}
    </div>
  );
}
