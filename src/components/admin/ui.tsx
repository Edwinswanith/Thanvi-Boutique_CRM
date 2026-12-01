"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { activeItem, type NavItem } from "./nav";

const STATUS_STYLE: Record<string, string> = {
  available: "bg-leaf-wash text-leaf",
  received: "bg-leaf-wash text-leaf",
  closed: "bg-leaf-wash text-leaf",
  paid: "bg-leaf-wash text-leaf",
  completed: "bg-leaf-wash text-leaf",
  approved: "bg-gold-wash text-ink",
  reserved: "bg-gold-wash text-ink",
  open: "bg-gold-wash text-ink",
  requested: "bg-gold-wash text-ink",
  review: "bg-gold-wash text-ink",
  in_transit: "bg-ink text-gold-bright",
  sold: "bg-ink/10 text-ink-soft",
  cancelled: "bg-ink/10 text-ink-soft",
  damaged: "bg-madder-wash text-madder",
  returned: "bg-madder-wash text-madder",
  missing: "bg-madder-wash text-madder",
};

export function StatusBadge({ status, label }: { status: string; label?: string }) {
  return (
    <span className={`inline-block rounded px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider ${STATUS_STYLE[status] ?? "bg-ink/10 text-ink"}`}>
      {label ?? status.replace("_", " ")}
    </span>
  );
}

export function SubNav({ tabs, label = "Section" }: { tabs: NavItem[]; label?: string }) {
  const pathname = usePathname();
  const selected = activeItem(pathname, tabs);
  return (
    <nav className="no-print mb-6 flex gap-1 overflow-x-auto border-b border-line" aria-label={label}>
      {tabs.map((t) => {
        const active = t === selected;
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active ? "page" : undefined}
            className={`-mb-px border-b-2 px-4 py-2 text-sm whitespace-nowrap transition-colors ${active ? "border-gold font-semibold text-ink" : "border-transparent text-ink-soft hover:text-ink"}`}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}

export function Notice({ kind, children }: { kind: "ok" | "err" | "warn"; children: React.ReactNode }) {
  const style = kind === "ok" ? "border-leaf/30 bg-leaf-wash text-leaf" : kind === "err" ? "border-madder/30 bg-madder-wash text-madder" : "border-gold/40 bg-gold-wash text-ink";
  return (
    <p role={kind === "err" ? "alert" : "status"} className={`rounded-md border px-3 py-2 text-sm ${style}`}>
      {children}
    </p>
  );
}
