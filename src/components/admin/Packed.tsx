import Link from "next/link";
import type { ReactNode } from "react";
import { packColumns } from "@/lib/headHome";

export interface PackedItem {
  key: string;
  /** Estimated height (in list rows) used to choose a column. */
  weight: number;
  node: ReactNode;
}

/**
 * Two columns with no holes on wide screens: each card goes to the column
 * that is shorter so far. On narrow screens the column wrappers dissolve
 * (display: contents) and `order` keeps the priority order.
 */
export function Packed({ items }: { items: PackedItem[] }) {
  if (items.length === 1) return <>{items[0].node}</>;
  const order = new Map(items.map((item, index) => [item.key, index]));
  return (
    <div className="flex flex-col gap-4 lg:grid lg:grid-cols-2 lg:items-start">
      {packColumns(items).map((column, index) => (
        <div key={index} className="contents lg:flex lg:flex-col lg:gap-4">
          {column.map((item) => <div key={item.key} style={{ order: order.get(item.key) }}>{item.node}</div>)}
        </div>
      ))}
    </div>
  );
}

/** One line of queues with nothing waiting, each linking to its full list. */
export function AllClear({ items, label = "Nothing waiting" }: { items: { key: string; title: string; href: string }[]; label?: string }) {
  if (!items.length) return null;
  return (
    <ul className="mb-5 flex flex-wrap items-center gap-2 text-sm" aria-label={label}>
      <li><span className="rounded bg-leaf-wash px-2 py-0.5 text-xs font-semibold text-leaf">All clear</span></li>
      {items.map((item) => (
        <li key={item.key}>
          <Link href={item.href} data-testid={"clear-" + item.key}
            className="inline-flex items-center gap-2 rounded-full border border-line bg-card px-3 py-1 hover:border-ink">
            {item.title} <b className="code">0</b>
          </Link>
        </li>
      ))}
    </ul>
  );
}
