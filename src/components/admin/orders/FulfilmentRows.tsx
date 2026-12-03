import Link from "next/link";
import { fulfilmentLabel, ONLINE_ORDERS_HREF, type FulfilmentRow } from "@/lib/onlineOrders";

const dateTime = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
});

export function FulfilmentRows({ rows }: { rows: FulfilmentRow[] }) {
  return (
    <ul className="divide-y divide-line">
      {rows.map((order) => (
        <li key={order.id}>
          <Link href={`${ONLINE_ORDERS_HREF}/${order.id}`}
            className="flex min-h-16 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 hover:bg-paper focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-gold sm:px-5">
            <div className="min-w-0">
              <p className="font-semibold">{order.title}{order.designs > 1 && ` + ${order.designs - 1} more`}</p>
              <p className="mt-1 flex flex-wrap gap-x-2 text-xs text-ink-soft">
                <span className="code break-all">{order.number}</span>
                <time dateTime={order.createdAt}>{dateTime.format(new Date(order.createdAt))}</time>
              </p>
            </div>
            <div className="flex items-center gap-3 text-sm">
              <span>{order.pieces} {order.pieces === 1 ? "piece" : "pieces"}</span>
              <span className={`rounded px-2 py-1 text-xs font-semibold ${order.cancelled ? "bg-line text-ink" : order.stage === "packed" ? "bg-ink text-paper" : "bg-gold-wash text-ink"}`}>
                {order.cancelled ? "Cancelled" : fulfilmentLabel[order.stage]}
              </span>
              <span aria-hidden="true">›</span>
            </div>
          </Link>
        </li>
      ))}
    </ul>
  );
}
