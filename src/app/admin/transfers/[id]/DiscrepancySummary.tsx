import Link from "next/link";
import type { ReactNode } from "react";
import { StatusBadge } from "@/components/admin/ui";
import { discrepancyProgress, outcomeLabel, SHORTAGE_REASON_LABEL } from "@/lib/transferDiscrepancy";
import { formatStepTime } from "@/lib/transferTimeline";
import type { DiscrepancyPiece, ReceiptState } from "@/server/services/transferDiscrepancyView";
import type { TransferView } from "@/server/services/transfers";

const RECEIPT: Record<ReceiptState, { text: string; style: string }> = {
  received: { text: "Received", style: "border-leaf/30 bg-leaf-wash text-leaf" },
  late: { text: "Received late", style: "border-leaf/30 bg-leaf-wash text-leaf" },
  missing: { text: "Missing", style: "border-madder/30 bg-madder-wash text-madder" },
  unexpected: { text: "Unexpected", style: "border-gold/40 bg-gold-wash text-ink" },
};

const MOVEMENT_TEXT: Record<string, string> = {
  dispatch: "Dispatched", transfer_receive: "Received", adjustment: "Stock correction", status_change: "Status changed", receive: "Goods receipt",
};

function SummaryCard({ label, value, tone, note }: { label: string; value: number; tone: "ink" | "leaf" | "madder" | "gold"; note?: string }) {
  const color = { ink: "text-ink", leaf: "text-leaf", madder: "text-madder", gold: "text-gold" }[tone];
  return (
    <div className="panel px-4 py-3">
      <p className="label mb-1">{label}</p>
      <p className={"code text-3xl font-semibold " + color}>{value}</p>
      {note && <p className="mt-1 text-xs text-ink-soft">{note}</p>}
    </div>
  );
}

export function DiscrepancyCards({ transfer }: { transfer: TransferView }) {
  const progress = discrepancyProgress(transfer);
  const received = transfer.items.filter((piece) => piece.received).length;
  const late = transfer.resolutions.filter((r) => r.outcome === "arrived_late").length;
  return (
    <section aria-label="Discrepancy summary" className={"grid gap-3 " + (progress.unexpected ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-3")}>
      <SummaryCard label="Dispatched" value={transfer.items.length} tone="ink" />
      <SummaryCard label="Received" value={received} tone="leaf" note={late ? `Includes ${late} received late` : undefined} />
      <SummaryCard label="Missing" value={progress.reported} tone="madder"
        note={progress.reported ? (progress.unresolved.length ? `${progress.unresolved.length} still to resolve` : "All accounted for") : undefined} />
      {progress.unexpected > 0 && <SummaryCard label="Unexpected" value={progress.unexpected} tone="gold" />}
    </section>
  );
}

function Photo({ transferId, piece, size }: { transferId: string; piece: DiscrepancyPiece; size: "sm" | "lg" }) {
  const box = size === "lg" ? "h-24 w-20" : "h-16 w-14";
  if (!piece.photoId) return <div className={box + " shrink-0 rounded bg-paper text-center text-[10px] leading-[4rem] text-ink-soft"} aria-hidden="true">No photo</div>;
  // eslint-disable-next-line @next/next/no-img-element -- Transfer-scoped image from GridFS.
  return <img className={box + " shrink-0 rounded object-cover"} src={`/api/transfers/${transferId}/photos/${piece.photoId}`} alt={piece.productName} />;
}

export function AffectedProducts({ transfer, pieces }: { transfer: TransferView; pieces: DiscrepancyPiece[] }) {
  const groups = new Map<string, DiscrepancyPiece[]>();
  for (const piece of pieces) groups.set(piece.sku || piece.code, [...(groups.get(piece.sku || piece.code) ?? []), piece]);
  return (
    <section className="panel p-4 sm:p-5" aria-labelledby="affected-products">
      <h2 className="display mb-3 text-xl" id="affected-products">Affected products</h2>
      <ul className="divide-y divide-line">
        {[...groups.values()].map((group) => (
          <li key={group[0].sku || group[0].code} className="flex flex-wrap items-start gap-4 py-3 first:pt-0 last:pb-0">
            <Photo transferId={transfer.id} piece={group[0]} size="sm" />
            <div className="min-w-48 flex-1">
              <p className="font-semibold break-words">{group[0].productName}</p>
              <p className="code text-xs text-ink-soft">{group[0].sku ? `SKU ${group[0].sku}` : "SKU unavailable"}</p>
              <ul className="mt-2 flex flex-wrap gap-2" aria-label={`Barcodes for ${group[0].productName}`}>
                {group.map((piece) => (
                  <li key={piece.code} className={"inline-flex items-center gap-2 rounded-md border px-2 py-1 text-xs " + RECEIPT[piece.receipt].style}>
                    <span className="code font-semibold">{piece.code}</span>
                    <span>{RECEIPT[piece.receipt].text}</span>
                  </li>
                ))}
              </ul>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="label mb-0.5">{label}</dt>
      <dd className="text-sm break-words">{children}</dd>
    </div>
  );
}

export function MissingPieces({ transfer, pieces }: { transfer: TransferView; pieces: DiscrepancyPiece[] }) {
  const missing = pieces.filter((piece) => transfer.shortCodes.includes(piece.code));
  if (!missing.length) return null;
  return (
    <section className="panel p-4 sm:p-5" aria-labelledby="missing-pieces">
      <h2 className="display mb-3 text-xl" id="missing-pieces">Missing piece details</h2>
      <ul className="space-y-4">
        {missing.map((piece) => (
          <li key={piece.code} className={"rounded-md border p-4 " + (piece.resolution ? "border-line bg-paper" : "border-madder/30 bg-madder-wash/40")}
            data-testid="missing-piece">
            <div className="flex flex-wrap items-start gap-4">
              <Photo transferId={transfer.id} piece={piece} size="lg" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Link href={`/admin/inventory/items/${encodeURIComponent(piece.code)}`} className="code text-lg font-semibold underline-offset-4 hover:underline">{piece.code}</Link>
                  {piece.resolution ? <StatusBadge status="completed" label="Resolved" /> : <StatusBadge status="missing" label="Missing" />}
                </div>
                <p className="mt-0.5 text-sm">{piece.productName} <span className="code text-xs text-ink-soft">· {piece.sku || "SKU unavailable"}</span></p>
              </div>
            </div>
            <dl className="mt-4 grid gap-x-6 gap-y-3 sm:grid-cols-2">
              <Fact label="Current inventory state">
                {piece.status ? <StatusBadge status={piece.status} label={piece.statusText} /> : piece.statusText}
              </Fact>
              <Fact label="Recorded location">{piece.locationName || "—"}{piece.binCode ? ` · bin ${piece.binCode}` : ""}</Fact>
              <Fact label="What this means">
                {piece.heldByTransfer
                  ? `Still held on ${transfer.ref}. It is not counted in ${transfer.from.name} or ${transfer.to.name} stock until it is resolved.`
                  : piece.resolution ? "Resolved. The stock record shows where the piece is now." : "The stock record has moved on since the receipt."}
              </Fact>
              <Fact label="Last stock movement">
                {piece.lastMovement ? (
                  <>{MOVEMENT_TEXT[piece.lastMovement.type] ?? piece.lastMovement.type} · {piece.lastMovement.from}{piece.lastMovement.to && piece.lastMovement.to !== piece.lastMovement.from ? ` → ${piece.lastMovement.to}` : ""}
                    <span className="block text-xs text-ink-soft">{piece.lastMovement.by} · {formatStepTime(piece.lastMovement.at)}</span></>
                ) : "No movements recorded"}
              </Fact>
              {piece.resolution && (
                <Fact label="Resolution">
                  {outcomeLabel(piece.resolution.outcome)} · now at {piece.resolution.locationName}
                  <span className="block text-xs text-ink-soft">{piece.resolution.by} · {formatStepTime(piece.resolution.at)}</span>
                  <span className="block whitespace-pre-wrap text-ink-soft">{piece.resolution.note}</span>
                </Fact>
              )}
            </dl>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ReportedInformation({ transfer }: { transfer: TransferView }) {
  const { investigation, differenceReview, shortageReport: report } = transfer;
  return (
    <section className="panel p-4 sm:p-5" aria-labelledby="reported-information">
      <h2 className="display mb-3 text-xl" id="reported-information">Reported information</h2>
      <div className="rounded-md border border-madder/25 bg-madder-wash/30 p-3" data-testid="shortage-report">
        <p className="label mb-2">Receiving employee&rsquo;s report</p>
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
          <Fact label="Reported by">{report?.by || transfer.receivedBy || "—"}</Fact>
          <Fact label="Reported at">{report?.locationName || transfer.to.name}</Fact>
          <Fact label="Reported on">{report ? formatStepTime(report.at) : transfer.receivedAt ? formatStepTime(transfer.receivedAt) : "—"}</Fact>
          <Fact label="Reason for reporting">{report ? SHORTAGE_REASON_LABEL[report.reason] : "Not recorded (reported before reasons were added)"}</Fact>
          {report && (
            <Fact label="Counts at reporting">
              {report.dispatched} dispatched · {report.received} received · <span className="text-madder">{report.missing} missing</span>
            </Fact>
          )}
          <Fact label="Employee notes">
            <span className="whitespace-pre-wrap">{report?.note || "No notes were added."}</span>
          </Fact>
        </dl>
      </div>
      <dl className="mt-4 grid gap-x-6 gap-y-3 sm:grid-cols-2">
        <Fact label="Dispatched by">{transfer.dispatchedBy || "—"}{transfer.dispatchedAt && <span className="block text-xs text-ink-soft">{formatStepTime(transfer.dispatchedAt)}</span>}</Fact>
        <Fact label={transfer.direct ? "Transfer notes" : "Request note"}>
          <span className="whitespace-pre-wrap">{transfer.note || "None"}</span>
        </Fact>
        {investigation && (
          <Fact label="Manager investigation notes">
            <strong>{outcomeLabel(investigation.outcome)}</strong>{investigation.code ? <span className="code"> · {investigation.code}</span> : null}
            <span className="block whitespace-pre-wrap text-ink-soft">{investigation.note}</span>
            <span className="block text-xs text-ink-soft">{investigation.by} · {formatStepTime(investigation.at)}</span>
          </Fact>
        )}
        {differenceReview && (
          <Fact label="Discrepancy reviewed">
            {differenceReview.by} · {formatStepTime(differenceReview.at)}
            <span className="block whitespace-pre-wrap text-ink-soft">{differenceReview.note}</span>
          </Fact>
        )}
      </dl>
    </section>
  );
}
