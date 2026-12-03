import type { Metadata } from "next";
import Link from "next/link";
import { z } from "zod";
import { FulfilmentRows } from "@/components/admin/orders/FulfilmentRows";
import { Forbidden, PageHeader } from "@/components/admin/PageHeader";
import { AppError } from "@/lib/api";
import { ONLINE_ORDERS_HREF } from "@/lib/onlineOrders";
import { pageActor } from "@/server/page";
import { getOnlineOrderQueue } from "@/server/services/orderFulfilment";

export const metadata: Metadata = { title: "Online orders" };

const PAGE_SIZE = 25;
const pageNumber = z.coerce.number().int().min(1).max(1_000_000).catch(1);

export default async function FulfilmentQueuePage({ searchParams }: {
  searchParams: Promise<{ view?: string; page?: string }>;
}) {
  const { actor } = await pageActor();
  const params = await searchParams;
  const history = params.view === "history";
  const page = pageNumber.parse(params.page);
  const queue = await getOnlineOrderQueue(actor, { history, page, limit: PAGE_SIZE }).catch((error: unknown) => {
    if (error instanceof AppError && error.status === 403) return null;
    throw error;
  });
  if (!queue) return <Forbidden />;

  const pages = Math.max(1, Math.ceil(queue.total / PAGE_SIZE));
  const pageHref = (number: number) => `${ONLINE_ORDERS_HREF}?${new URLSearchParams({ view: history ? "history" : "open", page: String(number) })}`;
  return (
    <>
      <PageHeader title="Online orders" description="Pick, pack and ship orders from Godown 2." />
      <nav aria-label="Order views" className="mb-4 flex flex-wrap gap-2">
        <Link href={ONLINE_ORDERS_HREF} className={`btn ${history ? "btn-ghost" : "btn-primary"}`} aria-current={!history ? "page" : undefined}>To fulfil</Link>
        <Link href={`${ONLINE_ORDERS_HREF}?view=history`} className={`btn ${history ? "btn-primary" : "btn-ghost"}`} aria-current={history ? "page" : undefined}>History</Link>
      </nav>
      <div className="panel overflow-hidden">
        {queue.rows.length > 0 ? <FulfilmentRows rows={queue.rows} /> : (
          <p className="px-5 py-6 text-ink-soft">
            {queue.total ? "There are no orders on this page." : history ? "Dispatched, delivered and cancelled orders will appear here." : "New website orders will appear here."}
          </p>
        )}
      </div>
      {(pages > 1 || page > 1) && (
        <nav aria-label="Order pages" className="mt-4 flex flex-wrap items-center gap-3 text-sm">
          {page > 1 && <Link href={pageHref(Math.min(page - 1, pages))} className="btn btn-ghost">Previous</Link>}
          <span>Page {Math.min(page, pages)} of {pages}</span>
          {page < pages && <Link href={pageHref(page + 1)} className="btn btn-ghost">Next</Link>}
        </nav>
      )}
    </>
  );
}
