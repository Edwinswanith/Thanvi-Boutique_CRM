"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/http";
import { receiptPieces, receivingStart, receivingSummary, piecesOnTheWay, type ReceivingHomeData } from "@/lib/receivingHome";
import { Empty, ICONS, istTime, Pill, Row, SendRow, TransitRow, WorkCard } from "./ReceivingCards";
import { ReceivingScene } from "./ReceivingScene";

const REFRESH_MS = 10_000;

function useLiveHome(initial: ReceivingHomeData, locationId?: string) {
  const [latest, setLatest] = useState<{ initial: ReceivingHomeData; data: ReceivingHomeData } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const query = locationId ? "?location=" + encodeURIComponent(locationId) : "";
    let pending = false;
    async function refresh() {
      if (pending || document.visibilityState === "hidden") return;
      pending = true;
      try {
        const data = await api<ReceivingHomeData>("/api/dashboard/receiving" + query, { signal: controller.signal });
        if (!controller.signal.aborted) setLatest({ initial, data });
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
  return latest?.initial === initial ? latest.data : initial;
}

export interface ReceivingLinks {
  receive: string;
  inventory: string;
  storage: string;
  incoming: string;
  sent: string;
  send?: string;
  count?: string;
  location?: string;
}

interface Props {
  initial: ReceivingHomeData;
  locationId?: string;
  links: ReceivingLinks;
  greeting: string;
  roleName: string;
}

export function ReceivingHome({ initial, locationId, links, greeting, roleName }: Props) {
  const home = useLiveHome(initial, locationId);
  const now = Date.parse(home.generatedAt);
  const start = receivingStart(home);
  const name = home.location?.name ?? "Your godown";
  const received = receiptPieces(home);
  const onRoad = piecesOnTheWay(home);

  return (
    <>
      <header className="rise mb-4 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div className="min-w-0">
          <h1 className="display text-4xl font-light">{greeting}</h1>
          <p className="mt-1 text-ink-soft" data-testid="receiving-summary">{receivingSummary(home)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 text-xs text-ink-soft">
          <span className="rounded-full bg-ink px-3 py-1 font-semibold text-paper">{name}</span>
          <span>{roleName} · receiving</span>
          <span className="flex items-center gap-1.5" aria-live="polite">
            <span key={home.generatedAt} className="gd-live size-2 rounded-full bg-leaf" aria-hidden="true" />Updated {istTime(home.generatedAt)}
          </span>
        </div>
      </header>

      <ReceivingScene home={home} start={start} links={links} />
      <p className="gd-sum">
        {home.available !== null && <span>{home.available} pieces in {name}</span>}
        <span>{received ? `${received} received today` : "No receipts yet"}</span>
        <span>{onRoad ? `${onRoad} on the way` : "Nothing on the way"}</span>
      </p>

      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-[auto_minmax(0,1fr)_auto_auto]">
        <Link href={links.receive} className="btn btn-primary px-6 py-3 text-base sm:col-span-2 lg:col-span-1">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">{ICONS.receive}</svg>
          Receive vendor stock
        </Link>
        <form action="/admin/inventory" method="get" className="flex overflow-hidden rounded-lg border border-line-strong bg-card focus-within:border-gold focus-within:shadow-[0_0_0_3px_var(--gold-wash)] sm:col-span-2 lg:col-span-1">
          {links.location && <input type="hidden" name="location" value={links.location} />}
          <label htmlFor="rc-find" className="sr-only">Find item</label>
          <input id="rc-find" name="q" autoComplete="off" placeholder="Find item: scan or type a barcode, SKU or name" className="min-w-0 flex-1 bg-transparent px-4 py-3 text-base outline-none" />
          <button className="btn rounded-none border-l border-line-strong">Find</button>
        </form>
        {links.send && <Link href={links.send} className="btn btn-gold py-3">Send stock</Link>}
        {links.count && <Link href={links.count} className="btn btn-ghost bg-card py-3">Count stock</Link>}
      </div>

      {home.incoming && home.incoming.total > 0 && (
        <div className="mb-5">
          <WorkCard id="rc-incoming" title="Coming back to you" what="Sent to this godown. Open it and scan each piece to receive it." count={home.incoming.total}
            icon={ICONS.receive} tint="bg-ink/5 text-ink" start={start === "incoming"} footer={{ href: links.incoming, label: "Incoming transfers", primary: true }}>
            <ul className="divide-y divide-line border-t border-line">{home.incoming.rows.map((row) => <TransitRow key={row.id} transfer={row} now={now} />)}</ul>
          </WorkCard>
        </div>
      )}

      <div className="grid items-start gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <WorkCard id="rc-received" step="1 · Receive" title="Received today" what="Vendor stock registered today. Open a receipt to reprint its labels."
          count={home.receipts.length} icon={ICONS.receive} tint="bg-ink/5 text-ink" start={start === "receive"} startLabel="Start here"
          footer={{ href: links.receive, label: "Receive a delivery", primary: true }}>
          {home.receipts.length ? (
            <ul className="divide-y divide-line border-t border-line">
              {home.receipts.slice(0, 3).map((receipt) => (
                <Row key={receipt.ref} href={"/admin/inventory/receipts/" + encodeURIComponent(receipt.ref)} title={receipt.product || receipt.ref} right={`${receipt.pieces} pcs`}>
                  <span className="code">{receipt.ref}</span>{receipt.vendor && <span>{receipt.vendor}</span>}<span>{istTime(receipt.at)}</span><Pill tone="wait">Labels</Pill>
                </Row>
              ))}
            </ul>
          ) : <p className="border-t border-line px-4 py-4 text-sm text-ink-soft">No receipts yet today.</p>}
        </WorkCard>

        {home.unshelved && (
          <WorkCard id="rc-bin" step="2 · Put away" title="Needs a bin" what={`Pieces at ${name} with no rack or shelf yet. Scan them into a bin.`}
            count={home.unshelved.total} icon={ICONS.bin} tint="bg-gold-wash text-gold" start={start === "shelve"} startLabel="Shelve these"
            footer={{ href: links.storage, label: "Open storage" }}>
            {home.unshelved.products.length ? (
              <ul className="divide-y divide-line border-t border-line">
                {home.unshelved.products.map((product) => (
                  <Row key={product.productId} href={links.inventory + (links.inventory.includes("?") ? "&" : "?") + "q=" + encodeURIComponent(product.sku)} title={product.name} right={`${product.pieces} pcs`}>
                    <span className="code">{product.sku}</span><Pill tone="wait">No bin</Pill>
                  </Row>
                ))}
              </ul>
            ) : <Empty>Every piece has a bin.</Empty>}
          </WorkCard>
        )}

        {home.send && (
          <WorkCard id="rc-send" step="3 · Send" title="Send stock out" what="Transfers that still need their pieces scanned and sent."
            count={home.send.total} icon={ICONS.send} tint="bg-maroon-wash text-maroon" start={start === "send"} startLabel="Send this first"
            footer={{ href: links.send ?? links.sent, label: links.send ? "Send stock" : "All transfers" }}>
            {home.send.rows.length
              ? <ul className="divide-y divide-line border-t border-line">{home.send.rows.map((row) => <SendRow key={row.id} transfer={row} />)}</ul>
              : <Empty>Nothing waiting to send.</Empty>}
          </WorkCard>
        )}

        {home.onTheWay && (
          <WorkCard id="rc-road" step="4 · Check" title="On the way" what="Sent from here. Waiting for the other place to scan them in."
            count={home.onTheWay.total} icon={ICONS.clock} tint="bg-ink/5 text-ink" start={false}
            footer={{ href: links.sent, label: "All sent transfers" }}>
            {home.onTheWay.rows.length
              ? <ul className="divide-y divide-line border-t border-line">{home.onTheWay.rows.map((row) => <TransitRow key={row.id} transfer={row} now={now} />)}</ul>
              : <Empty>Nothing on the road.</Empty>}
          </WorkCard>
        )}
      </div>
    </>
  );
}
