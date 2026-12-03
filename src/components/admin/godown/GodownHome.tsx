"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { godownSummary, nextGodownAction, outgoingCount, piecesOnTheWay, type GodownHomeData } from "@/lib/godownHome";
import { api } from "@/lib/http";
import { ONLINE_ORDERS_HREF } from "@/lib/onlineOrders";
import { FulfilmentRows } from "@/components/admin/orders/FulfilmentRows";
import { GodownCard } from "./GodownCards";
import { GodownScene } from "./GodownScene";

export interface GodownLinks {
  incoming: string;
  tasks: string;
  inventory: string;
  send?: string;
  count?: string;
  location?: string;
}

const REFRESH_MS = 10_000;

function useLiveHome(initial: GodownHomeData, locationId?: string) {
  const [latest, setLatest] = useState<{ initial: GodownHomeData; data: GodownHomeData; at: number } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const query = locationId ? "?location=" + encodeURIComponent(locationId) : "";
    let pending = false;
    async function refresh() {
      if (pending || document.visibilityState === "hidden") return;
      pending = true;
      try {
        const data = await api<GodownHomeData>("/api/dashboard/godown" + query, { signal: controller.signal });
        if (!controller.signal.aborted) setLatest({ initial, data, at: Date.now() });
      } catch {
        // Keep the last snapshot until the next refresh.
      } finally {
        pending = false;
      }
    }
    const timer = window.setInterval(refresh, REFRESH_MS);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [initial, locationId]);
  const fresh = latest?.initial === initial ? latest : null;
  return { home: fresh?.data ?? initial, updated: fresh?.at ?? null };
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

interface Props {
  initial: GodownHomeData;
  locationId?: string;
  links: GodownLinks;
  /** Server-rendered for the shop's time zone, so it never flips during hydration. */
  greeting: string;
  roleName: string;
}

export function GodownHome({ initial, locationId, links, greeting, roleName }: Props) {
  const { home, updated } = useLiveHome(initial, locationId);
  const next = nextGodownAction(home);
  const homeName = home.location?.name ?? "Your godown";
  const incoming = home.incoming ?? home.arriving?.rows.reduce((total, task) => total + piecesOnTheWay(task), 0) ?? 0;
  const outgoing = outgoingCount(home);
  const sources = [...new Set(home.arriving?.rows.map((task) => task.from.name) ?? [])];
  const cards = (["arriving", "requests", "direct"] as const).filter((lane) => home[lane]);
  const href = { arriving: links.incoming, requests: links.tasks, direct: links.tasks };

  return (
    <>
      <header className="rise mb-4 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div className="min-w-0">
          <h1 className="display text-4xl font-light">{greeting}</h1>
          <p className="mt-1 text-ink-soft" data-testid="godown-summary">{godownSummary(home)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 text-xs text-ink-soft">
          <span className="rounded-full bg-ink px-3 py-1 text-xs font-semibold text-paper">{homeName}</span>
          <span>{roleName}</span>
          <span className="flex items-center gap-1.5" aria-live="polite">
            <span key={updated ?? 0} className="gd-live size-2 rounded-full bg-leaf" aria-hidden="true" />
            {updated ? "Updated " + new Date(updated).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }) : "Live · every 10 s"}
          </span>
        </div>
      </header>

      <GodownScene
        homeName={homeName} sources={sources} available={home.available} incoming={incoming}
        outgoing={outgoing} destinations={home.destinations} next={next} links={links}
      />
      <p className="gd-sum">
        {home.available !== null && <span>{plural(home.available, "piece")} available in {homeName}</span>}
        <span>{incoming ? plural(incoming, "piece") + " arriving" : "Nothing arriving"}</span>
        <span>{plural(outgoing, "transfer")} to send</span>
      </p>

      <div className="mb-6 grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
        <form action="/admin/inventory" method="get" className="flex overflow-hidden rounded-lg border border-line-strong bg-card focus-within:border-gold focus-within:shadow-[0_0_0_3px_var(--gold-wash)]">
          {links.location && <input type="hidden" name="location" value={links.location} />}
          <label htmlFor="gd-find" className="sr-only">Find item</label>
          <input id="gd-find" name="q" autoComplete="off" placeholder="Find item: scan or type a barcode, SKU or name" className="min-w-0 flex-1 bg-transparent px-4 py-3 text-base outline-none" />
          <button className="btn rounded-none border-l border-line-strong">Find</button>
        </form>
        {links.send && <Link href={links.send} className="btn btn-gold py-3">Send stock</Link>}
        {links.count && <Link href={links.count} className="btn btn-ghost bg-card py-3">Count stock</Link>}
      </div>

      {home.onlineOrders && (
        <section aria-labelledby="godown-online-orders" className="panel mb-5 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-4 sm:px-5">
            <div>
              <h2 id="godown-online-orders" className="display text-xl">Online orders</h2>
              <p className="mt-1 text-sm text-ink-soft">{home.onlineOrders.total
                ? `${plural(home.onlineOrders.total, "order")} to pick, pack or ship`
                : "New website orders will appear here."}</p>
            </div>
            <Link href={ONLINE_ORDERS_HREF} className={`btn ${home.onlineOrders.total ? "btn-primary" : "btn-ghost"}`}>View online orders</Link>
          </div>
          <FulfilmentRows rows={home.onlineOrders.rows} />
        </section>
      )}
      <div className={`grid items-start gap-4 ${cards.length === 3 ? "lg:grid-cols-3" : cards.length === 2 ? "lg:grid-cols-2" : ""}`}>
        {cards.map((lane) => <GodownCard key={lane} lane={lane} data={home[lane]!} next={next} href={href[lane]} />)}
      </div>
    </>
  );
}
