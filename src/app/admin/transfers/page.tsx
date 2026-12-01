import type { Metadata } from "next";
import Link from "next/link";
import { Forbidden, PageHeader } from "@/components/admin/PageHeader";
import { ShortageReportLine, TransferStatusBadge } from "@/components/admin/TransferStatusBadge";
import { can } from "@/server/actor";
import { pageActor } from "@/server/page";
import { allLocationOptions, myLocations } from "@/server/services/myLocations";
import { describeWebReceipt, listTransferQueue, listTransferTasks, TRANSFERS_PER_PAGE, type TransferQueue } from "@/server/services/transferQueues";
import { canReceiveTransferAt } from "@/server/services/transferReceiving";
import { NewTransfer } from "./NewTransfer";

export const metadata: Metadata = { title: "Transfers" };

const queues: { key: TransferQueue; title: string }[] = [
  { key: "open", title: "Open" },
  { key: "tasks", title: "To act on" },
  { key: "incoming", title: "Incoming" },
  { key: "differences", title: "Differences" },
  { key: "history", title: "History" },
];

export default async function TransfersPage({ searchParams }: { searchParams: Promise<{ queue?: string; location?: string; mode?: string; page?: string }> }) {
  const { actor, allowed } = await pageActor("transfers.view");
  if (!allowed) return <Forbidden />;
  const [mine, all, params] = await Promise.all([myLocations(actor), allLocationOptions(), searchParams]);
  const selected = mine.find((location) => location.id === params.location);
  const queue = queues.find((option) => option.key === params.queue) ?? queues[0];
  const askedPage = Number(params.page);
  const page = Number.isSafeInteger(askedPage) && askedPage > 0 && askedPage <= 100_000 ? askedPage : 1;
  const offset = (page - 1) * TRANSFERS_PER_PAGE;
  const listing = queue.key === "tasks"
    ? await listTransferTasks(actor, selected?.id, TRANSFERS_PER_PAGE, offset)
    : await listTransferQueue(actor, queue.key, selected?.id, offset);
  const rows = await Promise.all(listing.rows.map(async (row) => {
    if ("transfer" in row) return row;
    const receipt = queue.key === "incoming" ? await describeWebReceipt(row) : undefined;
    const label = receipt ? (canReceiveTransferAt(actor, row.to) ? "Receive transfer" : "View incoming transfer") : null;
    return { transfer: row, label, receipt };
  }));

  const allowSend = can(actor, "transfers.direct") && mine.length > 0 && all.length > 1;
  const allowRequest = can(actor, "transfers.create") && mine.some((location) => location.type === "store") && all.some((location) => location.type === "godown");
  const initialMode = params.mode === "request" || params.mode === "direct" ? params.mode : undefined;
  const href = (key: TransferQueue, next = 1) => "/admin/transfers?" + new URLSearchParams({
    queue: key, ...(selected ? { location: selected.id } : {}), ...(next > 1 ? { page: String(next) } : {}),
  });

  return (
    <>
      <PageHeader title="Transfers" description="Request, send or receive stock. Each transfer keeps the same piece codes." />
      <nav aria-label="Transfer queues" className="mb-5 flex flex-wrap gap-2">
        {queues.map((option) => (
          <Link key={option.key} href={href(option.key)} aria-current={queue.key === option.key ? "page" : undefined}
            className={"rounded-full border px-3 py-1.5 text-sm " + (queue.key === option.key ? "border-ink bg-ink text-paper" : "border-line-strong bg-card hover:border-ink")}>
            {option.title}
          </Link>
        ))}
      </nav>
      {queue.key === "open" && (allowSend || allowRequest) && (
        <NewTransfer mine={mine} all={all} locationId={selected?.id} allowRequest={allowRequest} allowSend={allowSend}
          canDispatch={can(actor, "transfers.dispatch")} initialMode={initialMode} />
      )}
      <section aria-labelledby="transfer-list" className="mt-6">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="transfer-list" className="display text-2xl">{queue.key === "tasks" ? "Transfers to act on" : queue.title + " transfers"}</h2>
          <p className="text-sm text-ink-soft">{listing.total} {queue.key === "tasks" ? "pending actions" : "transfers"}</p>
        </div>
        <div className="panel divide-y divide-line">
          {rows.map(({ transfer, label, receipt }) => (
            <Link key={transfer.id} href={"/admin/transfers/" + transfer.id} className="grid gap-2 px-5 py-4 hover:bg-gold-wash/40 sm:grid-cols-[9rem_1fr_auto]">
              <div>
                <p className="code font-semibold">{transfer.ref}</p>
                <p className="text-xs text-ink-soft">{new Date(transfer.createdAt).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}</p>
              </div>
              <div className="text-sm">
                <p>{transfer.from.name} → {transfer.to.name}</p>
                {receipt && (
                  <p className="text-xs text-ink-soft">
                    {receipt.productNames.join(", ")} · {receipt.awaiting} {receipt.awaiting === 1 ? "piece" : "pieces"} awaiting receipt
                  </p>
                )}
                {transfer.reason && <p className="text-xs text-ink-soft">{transfer.reason.label}</p>}
                {transfer.status === "received" && <ShortageReportLine transfer={transfer} />}
              </div>
              <div className="flex flex-wrap items-center gap-3 text-sm">
                {label ? <span className="font-semibold">{label}</span> : <span className="text-ink-soft">
                  {transfer.items.length
                    ? transfer.items.filter((item) => item.received).length + " of " + transfer.items.length + " received"
                    : transfer.planIssue ? "Plan needs attention"
                      : transfer.direct && !transfer.planned ? "Direct transfer"
                        : transfer.lines.reduce((total, line) => total + line.qty, 0) + (transfer.planned ? " planned" : " requested")}
                </span>}
                <TransferStatusBadge transfer={transfer} />
              </div>
            </Link>
          ))}
          {!rows.length && <p className="px-5 py-6 text-sm text-ink-soft">No transfers on this page.</p>}
        </div>
        {(page > 1 || offset + TRANSFERS_PER_PAGE < listing.total) && (
          <nav aria-label="Transfer pages" className="mt-4 flex items-center gap-4 text-sm">
            {page > 1 && <Link className="underline" href={href(queue.key, page - 1)}>Previous page</Link>}
            <span>Page {page}</span>
            {offset + TRANSFERS_PER_PAGE < listing.total && <Link className="underline" href={href(queue.key, page + 1)}>Next page</Link>}
          </nav>
        )}
      </section>
    </>
  );
}
