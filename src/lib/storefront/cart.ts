import { z } from "zod";

export const MAX_QTY = 5;
export const MAX_CART_LINES = 50;
export const CART_COOKIE = "tb_cart";
export const cartIdSchema = z.uuidv4();

const slug = z.string().regex(/^[a-z0-9-]{1,80}$/);

export const cartActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("refresh") }),
  z.object({ action: z.literal("add"), slug, onlyIfMissing: z.boolean().optional() }),
  z.object({ action: z.literal("changeQuantity"), slug, delta: z.union([z.literal(-1), z.literal(1)]) }),
  z.object({ action: z.literal("remove"), slug }),
]);

export type CartAction = z.infer<typeof cartActionSchema>;

export interface CartItem {
  slug: string;
  title: string;
  /** Paise */
  price: number;
  availableQuantity?: number;
  image: string;
  colour: string;
  collection: string;
}

export interface CartLine extends CartItem {
  qty: number;
}

export type CartSelection = Pick<CartLine, "slug" | "title" | "qty">;

export interface CartSnapshot {
  lines: CartLine[];
  removed: string[];
}

export function quantityLimit(item: CartItem): number {
  return Math.min(MAX_QTY, item.availableQuantity ?? MAX_QTY);
}

const clamp = (qty: number, item: CartItem) => Math.max(0, Math.min(quantityLimit(item), Math.floor(qty)));

export function addLine(lines: readonly CartLine[], item: CartItem, qty = 1): CartLine[] {
  const existing = lines.find((l) => l.slug === item.slug);
  if (quantityLimit(item) === 0) return removeLine(lines, item.slug);
  if (!existing) return [...lines, { ...item, qty: clamp(qty, item) }];
  return lines.map((l) => (l.slug === item.slug ? { ...l, ...item, qty: clamp(l.qty + qty, item) } : l));
}

export function setQty(lines: readonly CartLine[], slug: string, qty: number): CartLine[] {
  return lines.flatMap((line) => {
    if (line.slug !== slug) return [line];
    const next = clamp(qty, line);
    return next > 0 ? [{ ...line, qty: next }] : [];
  });
}

export function removeLine(lines: readonly CartLine[], slug: string): CartLine[] {
  return lines.filter((l) => l.slug !== slug);
}

export function cartCount(lines: readonly CartLine[]): number {
  return lines.reduce((n, l) => n + l.qty, 0);
}

/** Paise */
export function cartSubtotal(lines: readonly CartLine[]): number {
  return lines.reduce((sum, l) => sum + l.price * l.qty, 0);
}

/** Applies live data; returns titles of pieces that are no longer on the website. */
export function refreshLines(lines: readonly CartSelection[], live: readonly CartItem[]): CartSnapshot {
  const bySlug = new Map(live.map((p) => [p.slug, p]));
  return {
    lines: lines.flatMap((l) => {
      const fresh = bySlug.get(l.slug);
      return fresh && quantityLimit(fresh) > 0 ? [{ ...fresh, qty: clamp(l.qty, fresh) }] : [];
    }),
    removed: lines.filter((l) => !bySlug.has(l.slug) || bySlug.get(l.slug)?.availableQuantity === 0).map((l) => l.title),
  };
}
