"use client";

import { useEffect, useRef, useState } from "react";

/** Counts ease to their new value after a refresh; instant with reduced motion. */
export function Count({ value }: { value: number }) {
  const [frame, setFrame] = useState<number | null>(null);
  const from = useRef(value);
  useEffect(() => {
    const start = from.current;
    from.current = value;
    if (start === value || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let id = 0;
    const t0 = performance.now();
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / 600);
      setFrame(k < 1 ? Math.round(start + (value - start) * (1 - (1 - k) ** 3)) : null);
      if (k < 1) id = requestAnimationFrame(step);
    };
    id = requestAnimationFrame(step);
    return () => cancelAnimationFrame(id);
  }, [value]);
  return <>{frame ?? value}</>;
}
