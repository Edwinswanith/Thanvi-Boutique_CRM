"use client";

import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/http";
import { cartCount, cartSubtotal, type CartAction, type CartLine, type CartSnapshot } from "@/lib/storefront/cart";

interface CartState {
  lines: CartLine[];
  count: number;
  subtotal: number;
  ready: boolean;
  error: string;
  removed: string[];
  bumpKey: number;
  drawerOpen: boolean;
  lastAdded: string | null;
  add: (slug: string, opts?: { openDrawer?: boolean; onlyIfMissing?: boolean }) => Promise<boolean>;
  changeQuantity: (slug: string, delta: -1 | 1) => Promise<boolean>;
  remove: (slug: string) => Promise<boolean>;
  closeDrawer: () => void;
  refresh: () => Promise<void>;
}

const CartContext = createContext<CartState | null>(null);

function requestCart(action: CartAction) {
  return api<CartSnapshot>("/api/shop/cart", { method: "POST", body: action });
}

export function CartProvider({ children }: { children: React.ReactNode }) {
  const [cart, setCart] = useState<CartSnapshot | null>(null);
  const [error, setError] = useState("");
  const [bumpKey, setBumpKey] = useState(0);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [lastAdded, setLastAdded] = useState<string | null>(null);
  const writes = useRef<Promise<unknown>>(Promise.resolve());
  const reads = useRef(Promise.resolve());
  const pathname = usePathname();
  const cartPage = pathname === "/shop/bag" || pathname === "/shop/checkout" ? pathname : null;
  const previousPage = useRef<string | null | undefined>(undefined);

  const refresh = useCallback(() => {
    const pendingWrites = writes.current;
    const read = reads.current.then(async () => {
      await pendingWrites;
      try {
        const fresh = await requestCart({ action: "refresh" });
        if (reads.current !== read || writes.current !== pendingWrites) return;
        setCart(fresh);
        setError("");
      } catch (error) {
        if (reads.current !== read || writes.current !== pendingWrites) return;
        setError(error instanceof Error ? error.message : "Could not load your bag.");
      }
    });
    reads.current = read;
    return read;
  }, []);

  useEffect(() => {
    const initial = previousPage.current === undefined;
    if (previousPage.current === cartPage) return;
    previousPage.current = cartPage;
    if (initial || cartPage) void refresh();
  }, [cartPage, refresh]);

  const change = useCallback((action: CartAction) => {
    // Keep rapid clicks in order while allowing a background refresh to finish independently.
    const save = writes.current.then(async () => {
      setError("");
      try {
        setCart(await requestCart(action));
        return true;
      } catch (error) {
        setError(error instanceof Error ? error.message : "Could not update your bag.");
        return false;
      }
    });
    writes.current = save;
    return save;
  }, []);

  const closeDrawer = useCallback(() => setDrawerOpen(false), []);

  const value = useMemo<CartState>(() => {
    const lines = cart?.lines ?? [];
    return {
      lines,
      count: cartCount(lines),
      subtotal: cartSubtotal(lines),
      ready: cart !== null,
      error,
      removed: cart?.removed ?? [],
      bumpKey,
      drawerOpen,
      lastAdded,
      add: async (slug, opts) => {
        if (!await change({ action: "add", slug, onlyIfMissing: opts?.onlyIfMissing })) return false;
        setBumpKey((k) => k + 1);
        setLastAdded(slug);
        if (opts?.openDrawer !== false) setDrawerOpen(true);
        return true;
      },
      changeQuantity: (slug, delta) => change({ action: "changeQuantity", slug, delta }),
      remove: (slug) => change({ action: "remove", slug }),
      closeDrawer,
      refresh,
    };
  }, [cart, error, bumpKey, drawerOpen, lastAdded, change, closeDrawer, refresh]);

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartState {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error("useCart must be used inside <CartProvider>");
  return ctx;
}
