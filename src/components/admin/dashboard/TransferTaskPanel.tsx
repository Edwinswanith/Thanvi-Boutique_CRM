import Link from "next/link";
import { ShortageReportLine, TransferStatusBadge } from "@/components/admin/TransferStatusBadge";
import { Notice } from "@/components/admin/ui";
import { discrepancyProgress } from "@/lib/transferDiscrepancy";
import type { TransferTaskRow, TransferTasks } from "@/server/services/transferQueues";

function affectedPieces(transfer: TransferTaskRow["transfer"]) {
  const progress = discrepancyProgress(transfer);
  if (progress.stage === "none") return "";
  const plural = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;
  const parts = [
    progress.reported ? plural(progress.reported, "missing piece") : "",
    progress.unexpected ? plural(progress.unexpected, "unexpected piece") : "",
    progress.reviewed && progress.unresolved.length ? `${progress.unresolved.length} still to resolve` : "",
  ];
  return parts.filter(Boolean).join(" · ");
}

function TaskLink({ transfer, label, receipt }: TransferTaskRow) {
  const affected = affectedPieces(transfer);
  return (
    <Link href={"/admin/transfers/" + transfer.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-4 text-sm hover:bg-gold-wash/35">
      <span className="min-w-0">
        <span className="block"><strong>{transfer.ref}</strong> · {transfer.from.name} → {transfer.to.name}</span>
        {affected && <span className="mt-1 block text-madder" data-testid="task-affected">{affected}</span>}
        {affected && <ShortageReportLine transfer={transfer} />}
        {receipt && (
          <span className="mt-1 block break-words text-ink-soft">
            {receipt.productNames.join(", ")} · {receipt.awaiting} {receipt.awaiting === 1 ? "piece" : "pieces"} awaiting receipt
          </span>
        )}
      </span>
      <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-semibold text-ink">{label}</span>
        <TransferStatusBadge transfer={transfer} />
      </span>
    </Link>
  );
}

export function TransferTaskPanel({ tasks, locationId }: { tasks: TransferTasks; locationId?: string }) {
  const query = locationId ? "&location=" + encodeURIComponent(locationId) : "";

  return (
    <section aria-labelledby="pending-transfers" className="mb-8">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 id="pending-transfers" className="display text-xl">Transfers to act on</h2>
          {tasks.total > 0 && <p className="mt-1 text-sm text-ink-soft">{tasks.total} pending {tasks.total === 1 ? "action" : "actions"}{tasks.approvals > 0 ? " · " + tasks.approvals + " awaiting approval" : ""}</p>}
        </div>
        {tasks.total > 0 && <Link href={"/admin/transfers?queue=tasks" + query} className="text-sm underline">View all {tasks.total}</Link>}
      </div>
      {tasks.webReceivingUnassigned && (
        <div className="mb-3">
          <Notice kind="warn">
            WEB stock is awaiting receipt. Assign a WEB receiving employee in{" "}
            <Link href="/admin/settings/roles" className="font-semibold underline">Roles &amp; permissions</Link>.
          </Notice>
        </div>
      )}
      {tasks.rows.length > 0 && <div className="panel divide-y divide-line">
        {tasks.rows.map((row) => <TaskLink key={row.transfer.id} {...row} />)}
      </div>}
      {tasks.monitoring.length > 0 && (
        <div className="panel divide-y divide-line mt-3">
          <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm">
            <h3 className="font-semibold">Incoming WEB stock to monitor</h3>
            <Link href={"/admin/transfers?queue=incoming" + query} className="underline">View incoming</Link>
          </div>
          {tasks.monitoring.map((row) => <TaskLink key={row.transfer.id} {...row} />)}
        </div>
      )}
      {tasks.rows.length === 0 && tasks.monitoring.length === 0 && !tasks.webReceivingUnassigned &&
        <p className="panel px-5 py-4 text-sm text-ink-soft">You’re up to date on transfers.</p>}
    </section>
  );
}
