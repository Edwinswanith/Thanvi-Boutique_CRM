import type { CatalogStatus } from "@/server/services/catalog";

const publishing = {
  published: { label: "Live on website", colour: "bg-leaf-wash text-leaf" },
  draft: { label: "Draft", colour: "bg-gold-wash text-ink" },
  unlisted: { label: "Not on website", colour: "bg-paper text-ink-soft" },
} as const;

export function CatalogStatusBadge({ status }: { status: CatalogStatus }) {
  const { label, colour } = publishing[status];
  return <span className={`inline-block rounded px-2 py-0.5 text-[11px] font-semibold ${colour}`}>{label}</span>;
}

export function onlineQuantity(quantity: number) {
  return `${quantity} ${quantity === 1 ? "piece" : "pieces"} available at Godown 2`;
}
