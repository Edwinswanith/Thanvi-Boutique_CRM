import type { PlaceType } from "@/lib/godownHome";

export function PlaceIcon({ type, size = 15 }: { type: PlaceType | null; size?: number }) {
  const common = { width: size, height: size, viewBox: "0 0 24 24", fill: "none", strokeWidth: 2, "aria-hidden": true, className: "flex-none" } as const;
  if (type === "store") return <svg {...common} stroke="var(--maroon)"><path d="M4 9h16l-1.5-4h-13zM5 9v11h14V9M10 20v-5h4v5" /></svg>;
  if (type === "online") return <svg {...common} stroke="var(--gold)"><rect x="3" y="4" width="18" height="12" rx="1" /><path d="M8 20h8M12 16v4" /></svg>;
  return <svg {...common} stroke="currentColor"><path d="M3 10l9-6 9 6v10H3zM8 20v-6h8v6" /></svg>;
}
