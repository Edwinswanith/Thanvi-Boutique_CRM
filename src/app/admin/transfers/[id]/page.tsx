import type { Metadata } from "next";
import type { Actor } from "@/server/actor";
import { Forbidden, PageHeader } from "@/components/admin/PageHeader";
import { TransferStatusBadge } from "@/components/admin/TransferStatusBadge";
import { Notice } from "@/components/admin/ui";
import { AppError } from "@/lib/api";
import { discrepancyProgress } from "@/lib/transferDiscrepancy";
import { formatStepTime } from "@/lib/transferTimeline";
import { PICK_INSTRUCTION, TRANSFER_KIND_LABEL, transferKind } from "@/lib/transferKind";
import { can, canAccessLocation } from "@/server/actor";
import { pageActor } from "@/server/page";
import { listBins } from "@/server/services/bins";
import { canCorrectStock } from "@/server/services/transferDiscrepancies";
import { describeDiscrepancy } from "@/server/services/transferDiscrepancyView";
import { incompletePlanMessage } from "@/server/services/transferPlans";
import { canReceiveTransferAt, describeIncomingProducts, isWebReceiptLocation, outstandingReceiptCodes } from "@/server/services/transferReceiving";
import { describeTransferStock, getTransfer, type TransferView } from "@/server/services/transfers";
import { AffectedProducts, DiscrepancyCards, MissingPieces, ReportedInformation } from "./DiscrepancySummary";
import { DiscrepancyResolution } from "./DiscrepancyResolution";
import { DispatchWorkspace } from "./DispatchWorkspace";
import { ReceivingWorkspace } from "./ReceivingWorkspace";
import { RequestedProducts } from "./RequestedProducts";
import { TransferActions, type TransferControls } from "./TransferActions";
import { TransferPlanEditor } from "./TransferPlanEditor";
import { TransferTimeline } from "./TransferTimeline";

export const metadata: Metadata = { title: "Transfer" };
const dateTime = (at: string) => new Date(at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });

function nextAction(transfer: TransferView, controls: TransferControls, discrepancy: boolean, receivingView: boolean) {
  switch (transfer.status) {
    case "requested":
      return controls.approve ? "Review the request and approve or reject it." : "Awaiting approval for stock from " + transfer.from.name + ".";
    case "approved":
      return controls.dispatch ? (transfer.direct && !transfer.planned
        ? `Choose the pieces to send from ${transfer.from.name}, verify their tags, then review and confirm the dispatch.`
        : `Pick the ${transfer.planned ? "planned pieces" : "approved pieces"} at ${transfer.from.name}, verify their tags, then review and confirm the dispatch.`) :
        (transfer.direct ? "" : "Request approved. ") + "Awaiting dispatch from " + transfer.from.name + ".";
    case "in_transit":
      return controls.receive ? `Check the pieces that arrived at ${transfer.to.name}, then confirm receipt.` : "Stock in transit. Awaiting receipt at " + transfer.to.name + ".";
    case "received":
      if (discrepancy && !transfer.differenceReview) return transfer.shortCodes.length ? "Shortage reported. Missing pieces are awaiting manager review." : "Receipt recorded. Discrepancies are awaiting review.";
      if (receivingView && !transfer.shortCodes.length) return `All pieces received successfully. Stock was added to ${transfer.to.name}.`;
      return `Receipt recorded at ${transfer.to.name}.`;
    case "cancelled":
      return transfer.rejected ? "The approver rejected this request." : "This transfer was cancelled.";
  }
}

type Direction = "outgoing" | "incoming" | null;

/** What kind of transfer this is, who started it, and which way the stock moves for this viewer. */
function TransferPurpose({ transfer, direction, picking }: { transfer: TransferView; direction: Direction; picking: boolean }) {
  const kind = transferKind(transfer);
  const origin = kind === "request"
    ? `Requested by ${transfer.requestedBy || "the shop"} for ${transfer.to.name}` + (transfer.approvedBy && transfer.status !== "requested" && !transfer.rejected ? ` · approved by ${transfer.approvedBy}` : "")
    : `Started directly by ${transfer.requestedBy || "godown staff"} at ${transfer.from.name} · no shop request or approval needed`;
  return (
    <section aria-label="Transfer type" className="rounded-md border border-line bg-card px-4 py-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded bg-ink px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-paper">{TRANSFER_KIND_LABEL[kind]}</span>
        {direction && (
          <span className={"rounded border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider " + (direction === "outgoing" ? "border-gold/60 bg-gold-wash text-ink" : "border-leaf/40 bg-leaf-wash text-leaf")}>
            {direction === "outgoing" ? "Outgoing" : "Incoming"}
          </span>
        )}
      </div>
      <p className="mt-2 text-ink-soft" data-testid="transfer-origin">{origin}.</p>
      {direction && (
        <p className="mt-1 font-semibold">
          {direction === "outgoing" ? <>Sending from {transfer.from.name} (your location) to {transfer.to.name}.</>
            : <>Arriving at {transfer.to.name} (your location) from {transfer.from.name}.</>}
        </p>
      )}
      {picking && <p className="mt-1" data-testid="pick-instruction">{PICK_INSTRUCTION[kind]}</p>}
    </section>
  );
}

/** Received transfer with shortages or unexpected pieces: summary, pieces, report, then investigation and resolution. */
async function DiscrepancyWorkspace({ actor, transfer }: { actor: Actor; transfer: TransferView }) {
  const details = await describeDiscrepancy(actor, transfer);
  const progress = discrepancyProgress(transfer);
  const open = details.pieces.filter((piece) => progress.unresolved.includes(piece.code));
  return (
    <div className="min-w-0 space-y-5">
      <DiscrepancyCards transfer={transfer} />
      <AffectedProducts transfer={transfer} pieces={details.pieces} />
      <MissingPieces transfer={transfer} pieces={details.pieces} />
      <ReportedInformation transfer={transfer} />
      {progress.resolved ? (
        <Notice kind="ok">Discrepancy resolved{progress.resolvedBy ? ` by ${progress.resolvedBy}` : ""}{progress.resolvedAt ? ` · ${formatStepTime(progress.resolvedAt)}` : ""}. Every missing piece has a recorded stock resolution.</Notice>
      ) : can(actor, "transfers.resolve") ? (
        <DiscrepancyResolution transferId={transfer.id} reference={transfer.ref} source={transfer.from} destination={transfer.to}
          pieces={open} locations={details.locations} reviewed={progress.reviewed} canCorrect={canCorrectStock(actor)}
          saved={transfer.investigation} />
      ) : (
        <Notice kind="warn">{progress.reviewed ? "Reviewed. A manager still needs to record a stock resolution for each missing piece." : "Awaiting manager review of the missing pieces."}</Notice>
      )}
    </div>
  );
}

export default async function TransferPage({ params }: { params: Promise<{ id: string }> }) {
  const { actor, allowed } = await pageActor("transfers.view");
  if (!allowed) return <Forbidden />;
  let transfer;
  try {
    transfer = await getTransfer(actor, (await params).id);
  } catch (err) {
    return <div className="panel mx-auto mt-16 max-w-md p-8 text-center"><p className="display text-2xl">{err instanceof AppError ? err.message : "Not found"}</p></div>;
  }
  const source = canAccessLocation(actor, transfer.from.id);
  const destination = canAccessLocation(actor, transfer.to.id);
  const canReceiveAtDestination = canReceiveTransferAt(actor, transfer.to);
  const canMonitorWeb = destination && isWebReceiptLocation(transfer.to);
  const discrepancy = transfer.shortCodes.length > 0 || transfer.excessCodes.length > 0;
  const controls = {
    approve: source && can(actor, "transfers.approve") && transfer.status === "requested",
    dispatch: source && can(actor, "transfers.dispatch") && transfer.status === "approved",
    receive: canReceiveAtDestination && transfer.status === "in_transit" && outstandingReceiptCodes(transfer).length > 0,
    cancel: can(actor, "transfers.cancel") && (transfer.status === "requested" || transfer.status === "approved"),
  };
  const receivingView = controls.receive || (transfer.items.length > 0 && (
    (transfer.status === "in_transit" && canMonitorWeb) ||
    (transfer.status === "received" && (canReceiveAtDestination || canMonitorWeb))
  ));
  const canEditPlan = source && can(actor, "transfers.direct") && transfer.status === "approved" && Boolean(transfer.planVersion);
  const [lines, incoming, bins] = await Promise.all([
    receivingView ? [] : describeTransferStock(transfer),
    receivingView ? describeIncomingProducts(transfer) : [],
    controls.receive ? listBins(actor, transfer.to.id) : [],
  ]);
  const planIssue = transfer.status === "approved" && transfer.planned
    ? transfer.planIssue ?? (lines.some((product) => product.available === null) ? incompletePlanMessage : null) : null;
  const requestApproval = !transfer.direct && transfer.status === "requested";
  const approvedRequest = !transfer.direct && transfer.status === "approved";
  const stockBlocked = (requestApproval || approvedRequest)
    && (!lines.length || lines.some((product) => product.available === null || product.available < product.qty));
  const canDispatch = controls.dispatch && !planIssue && !stockBlocked;
  const direction: Direction = canDispatch || (transfer.status === "approved" && source && !destination) ? "outgoing"
    : receivingView || (transfer.status === "in_transit" && destination && !source) ? "incoming" : null;
  const noticeStyle = canDispatch || controls.receive ? "border-gold/30 bg-gold-wash"
    : receivingView && transfer.status === "received" && !discrepancy ? "border-leaf/30 bg-leaf-wash text-leaf" : "border-line-strong bg-card";
  return (
    <>
      <PageHeader eyebrow={TRANSFER_KIND_LABEL[transferKind(transfer)] + " · " + transfer.from.code + " → " + transfer.to.code}
        title={transfer.ref} description={transfer.from.name + " → " + transfer.to.name} actions={<TransferStatusBadge transfer={transfer} />} />
      {transfer.status === "received" && discrepancy ? (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_17rem]">
          <DiscrepancyWorkspace actor={actor} transfer={transfer} />
          <TransferTimeline transfer={transfer} reference={transfer.ref} />
        </div>
      ) : (
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_16rem]">
        <div className="min-w-0 space-y-5">
          {stockBlocked ? (
            <Notice kind="err">
              <strong>Insufficient stock.</strong>{" "}
              {requestApproval ? "The request needs the full quantity at the source before approval. Replenish the godown or reject the request."
                : transfer.reservedAt ? "The reserved quantity is incomplete. Have an authorized user cancel the transfer so the shop can submit a corrected request."
                : `Replenish ${transfer.from.name} and recheck stock, or have an authorized user cancel the transfer so the shop can submit a corrected request.`}
            </Notice>
          ) : planIssue ? <Notice kind="err">{canEditPlan || controls.cancel ? planIssue : "The saved transfer plan needs attention. Ask the sending team to review it."}</Notice> : (
            <div className={"flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-md border px-4 py-3 text-sm " + noticeStyle}>
              <p className="font-semibold" role="status">{nextAction(transfer, controls, discrepancy, receivingView)}</p>
              {(canDispatch || controls.receive) && <a className="font-semibold underline underline-offset-4" href="#transfer-barcode">Go to barcode entry</a>}
            </div>
          )}
          <TransferPurpose transfer={transfer} direction={direction} picking={canDispatch} />
          {(transfer.reason || transfer.note) && (
            <dl className="grid gap-x-6 gap-y-2 rounded-md border border-line bg-card px-4 py-3 text-sm sm:grid-cols-[auto_1fr]">
              {transfer.reason && <>
                <dt className="font-semibold">Transfer reason</dt>
                <dd data-testid="transfer-reason">{transfer.reason.label}</dd>
              </>}
              {transfer.note && <>
                <dt className="font-semibold">{transfer.direct ? "Additional notes" : "Request note"}</dt>
                <dd className="whitespace-pre-wrap text-ink-soft">{transfer.note}</dd>
              </>}
            </dl>
          )}
          {canDispatch ? <DispatchWorkspace key={`${transfer.id}-${transfer.planVersion ?? 0}`} transfer={transfer} products={lines}
            canCancel={controls.cancel} canEditPlan={canEditPlan} /> : (
            <>
              {receivingView ? <ReceivingWorkspace key={transfer.id} transfer={transfer} products={incoming} bins={bins.map(({ id, code }) => ({ id, code }))} canReceive={controls.receive} />
                : <RequestedProducts transferId={transfer.id} location={transfer.from.name} products={lines} planned={transfer.planned}
                  requestApproval={requestApproval} approvedRequest={approvedRequest}
                  actions={canEditPlan && <TransferPlanEditor key={transfer.planVersion} transfer={transfer} products={lines} />} />}
              <TransferActions key={transfer.id + transfer.status} transfer={transfer} can={controls} stockBlocked={stockBlocked} />
            </>
          )}
          {((!receivingView && transfer.items.length > 0) || transfer.excessCodes.length > 0 || transfer.differenceReview) && (
            <section className="panel p-5">
              {receivingView ? <h2 className="display mb-2 text-xl">Receipt discrepancies</h2> : (
                <>
                  <h2 className="display mb-2 text-xl">Pieces ({transfer.items.filter((item) => item.received).length}/{transfer.items.length} received)</h2>
                  <ul className="code grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
                    {transfer.items.map((item) => <li key={item.code} className={item.received ? "text-leaf" : transfer.shortCodes.includes(item.code) ? "text-madder" : ""}>
                      {item.received ? "✓" : transfer.shortCodes.includes(item.code) ? "✗" : "·"} {item.code}
                    </li>)}
                  </ul>
                  {transfer.shortCodes.length > 0 && <p className="mt-3 text-sm text-madder">Short (sent but not received): {transfer.shortCodes.join(", ")}</p>}
                </>
              )}
              {transfer.excessCodes.length > 0 && <p className="mt-1 text-sm text-madder">Excess (scanned but not on this transfer): {transfer.excessCodes.join(", ")}</p>}
              {transfer.differenceReview && (
                <div className="mt-3 border-t border-line pt-3 text-sm">
                  <p>Reviewed by {transfer.differenceReview.by} · {dateTime(transfer.differenceReview.at)}</p>
                  <p className="whitespace-pre-wrap text-ink-soft">{transfer.differenceReview.note}</p>
                </div>
              )}
            </section>
          )}
        </div>
        <TransferTimeline transfer={transfer} reference={transfer.ref} />
      </div>
      )}
    </>
  );
}
