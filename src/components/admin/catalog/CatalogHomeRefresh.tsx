"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

export function CatalogHomeRefresh() {
  const router = useRouter();

  useEffect(() => {
    const refresh = () => router.refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [router]);

  return null;
}
