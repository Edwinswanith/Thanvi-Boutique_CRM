import { DISCREPANCY_STAGE_TEXT, discrepancyProgress, receivedStatusLabel, SHORTAGE_REASON_LABEL } from "@/lib/transferDiscrepancy";
import type { TransferView } from "@/server/services/transfers";
import { StatusBadge } from "./ui";

type BadgeTransfer = Pick<TransferView, "direct" | "status" | "rejected" | "shortCodes" | "excessCodes" | "differenceReview" | "resolutions" | "items">;

/**
 * Transfer status plus, for a receipt with shortages, where the discrepancy stands.
 * The internal status stays "received": receiving finished, but missing pieces may not be accounted for.
 */
export function TransferStatusBadge({ transfer }: { transfer: BadgeTransfer }) {
  const status = transfer.rejected ? "rejected" : transfer.status;
  const shortage = receivedStatusLabel(transfer);
  const stage = discrepancyProgress(transfer).stage;
  // Display only: the stored status stays in_transit until receiving closes.
  const partial = status === "in_transit" && transfer.items.some((piece) => piece.received);
  if (!shortage) return <StatusBadge status={status} label={transfer.direct && status === "approved" ? "Ready to dispatch" : partial ? "Partially received" : undefined} />;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5" data-testid="transfer-status">
      <StatusBadge status={transfer.shortCodes.length ? "missing" : "review"} label={shortage} />
      <StatusBadge status={stage === "resolved" ? "completed" : "review"} label={DISCREPANCY_STAGE_TEXT[stage]} />
    </span>
  );
}

const reportedOn = (at: string) => new Date(at).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" });

/** One line for lists: the missing barcodes and the employee's report. No money values: loss is decided in the investigation. */
export function ShortageReportLine({ transfer }: { transfer: Pick<TransferView, "shortageReport"> }) {
  const report = transfer.shortageReport;
  if (!report) return null;
  const shown = report.codes.slice(0, 3).join(", ") + (report.codes.length > 3 ? ` +${report.codes.length - 3} more` : "");
  return (
    <span className="mt-1 block break-words text-xs text-ink-soft" data-testid="shortage-line">
      <span className="code">{shown}</span> · {SHORTAGE_REASON_LABEL[report.reason]} · reported by {report.by} on {reportedOn(report.at)}
    </span>
  );
}
