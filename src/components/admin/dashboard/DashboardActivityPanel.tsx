"use client";

import { useEffect, useState, type ReactNode } from "react";
import { api } from "@/lib/http";
import type { DashboardActivity } from "@/server/services/dashboardActivity";
import { TransferTaskPanel } from "./TransferTaskPanel";

interface Props {
  initial: DashboardActivity;
  locationId?: string;
  salesMetrics: { label: string; value: string }[];
  children: ReactNode;
}

export function DashboardActivityPanel({ initial, locationId, salesMetrics, children }: Props) {
  const [latest, setLatest] = useState<{ initial: DashboardActivity; data: DashboardActivity } | null>(null);
  const { tasks, stock } = latest?.initial === initial ? latest.data : initial;
  const query = locationId ? "?location=" + encodeURIComponent(locationId) : "";

  useEffect(() => {
    if (!initial.tasks && !initial.stock) return;
    const controller = new AbortController();
    let pending = false;
    async function refresh() {
      if (pending || document.visibilityState === "hidden") return;
      pending = true;
      try {
        const data = await api<DashboardActivity>("/api/dashboard/activity" + query, { signal: controller.signal });
        if (!controller.signal.aborted) setLatest({ initial, data });
      } catch {
        // Keep the previous snapshot until the next refresh.
      } finally {
        pending = false;
      }
    }
    const timer = window.setInterval(refresh, 10_000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [initial, query]);

  const metrics = [
    ...(stock ? [{ label: "Available pieces", value: stock.available }, { label: "Incoming pieces", value: stock.incoming }] : []),
    ...salesMetrics,
  ];
  return (
    <>
      {tasks && <TransferTaskPanel tasks={tasks} locationId={locationId} />}
      {children}
      {metrics.length > 0 && (
        <dl className={`mb-8 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line ${metrics.length > 2 ? "sm:grid-cols-4" : ""}`}>
          {metrics.map(({ label, value }) => (
            <div key={label} className="bg-card px-5 py-4">
              <dt className="text-sm text-ink-soft">{label}</dt>
              <dd className="display mt-1 text-2xl">{value}</dd>
            </div>
          ))}
        </dl>
      )}
    </>
  );
}
