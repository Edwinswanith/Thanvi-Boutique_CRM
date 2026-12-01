import mongoose, { Types, type ClientSession } from "mongoose";
import { z } from "zod";
import { AppError } from "@/lib/api";
import { normalizeBarcode } from "@/lib/barcodeScan";
import {
  DISCREPANCY_OUTCOMES, INVESTIGATION_NOTE_MAX, INVESTIGATION_NOTE_MIN, RESOLVING_OUTCOMES, discrepancyProgress,
  outcomeEffect, outcomeLabel, type ResolvingOutcome,
} from "@/lib/transferDiscrepancy";
import { objectId } from "@/lib/validation/inventory";
import { Item } from "@/models/Item";
import { Location } from "@/models/Location";
import { Transfer } from "@/models/Transfer";
import { can, canAccessLocation, type Actor } from "@/server/actor";
import { oid } from "@/server/scope";
import { writeAudit } from "./audit";
import { transitionItem } from "./stockLedger";
import { getTransfer, type TransferView } from "./transfers";

/**
 * Discrepancy investigation (notes only, never stock) and resolution (an
 * authorised, audited stock correction per missing barcode). A piece keeps its
 * original barcode: it is moved out of `in_transit` exactly once.
 */

const code = z.string().trim().toUpperCase().min(1).max(40);
const note = z.string().trim()
  .min(INVESTIGATION_NOTE_MIN, `Describe what you checked (at least ${INVESTIGATION_NOTE_MIN} characters)`)
  .max(INVESTIGATION_NOTE_MAX);

const investigationInput = z.object({ outcome: z.enum(DISCREPANCY_OUTCOMES), note, code: code.optional() });

const resolutionInput = z.object({
  code,
  outcome: z.enum(RESOLVING_OUTCOMES),
  note,
  verifiedCode: z.string().max(60).default(""),
  locationId: objectId.optional(),
  confirmSearch: z.boolean().default(false),
});

export const CORRECTION_PERMISSIONS = ["transfers.resolve", "counts.approve"] as const;

/** Inventory corrections need the discrepancy permission plus the stock-adjustment approval authority. */
export function canCorrectStock(actor: Actor) {
  return CORRECTION_PERMISSIONS.every((permission) => can(actor, permission));
}

type TransferLean = NonNullable<Awaited<ReturnType<typeof loadTransfer>>>;

async function loadTransfer(actor: Actor, id: string, session?: ClientSession) {
  const transfer = await Transfer.findById(oid(id, "transfer")).session(session ?? null).lean();
  const visible = transfer && (canAccessLocation(actor, String(transfer.fromLocationId)) || canAccessLocation(actor, String(transfer.toLocationId)));
  if (!visible) throw new AppError("Transfer not found", 404);
  return transfer;
}

function facts(transfer: TransferLean) {
  return {
    status: transfer.status,
    shortCodes: transfer.shortCodes,
    excessCodes: transfer.excessCodes,
    differenceReview: transfer.differencesReviewedAt ? { by: transfer.differencesReviewedBy ?? "", at: transfer.differencesReviewedAt.toISOString() } : null,
    resolutions: (transfer.resolutions ?? []).map((r) => ({ code: r.code, by: r.by, at: r.at.toISOString() })),
  };
}

function assertOpenDiscrepancy(transfer: TransferLean) {
  if (transfer.status !== "received") throw new AppError("Finish receiving before investigating discrepancies", 409);
  const progress = discrepancyProgress(facts(transfer));
  if (progress.stage === "none") throw new AppError("There are no discrepancies on this transfer", 409);
  if (progress.resolved) throw new AppError("This discrepancy is already resolved", 409);
  return progress;
}

/** Saves the investigation so far. Never changes stock or closes the discrepancy. */
export async function saveInvestigation(actor: Actor, id: string, input: unknown): Promise<TransferView> {
  if (!can(actor, "transfers.resolve")) throw new AppError("You don't have permission to do this", 403);
  const data = investigationInput.parse(input);
  const transfer = await loadTransfer(actor, id);
  assertOpenDiscrepancy(transfer);
  if (data.code && ![...transfer.shortCodes, ...transfer.excessCodes].includes(data.code)) {
    throw new AppError(`${data.code} is not a discrepancy on this transfer`, 422);
  }
  const investigation = { outcome: data.outcome, note: data.note, code: data.code ?? "", by: actor.name, at: new Date() };
  const result = await Transfer.updateOne({ _id: transfer._id, status: "received" }, { $set: { investigation } });
  if (!result.matchedCount) throw new AppError("Transfer changed. Refresh and try again.", 409);
  await writeAudit(actor, {
    action: "transfer.investigation_note", entity: "transfer", entityId: id, reference: transfer.ref,
    before: transfer.investigation ?? null, after: { ...investigation, outcomeLabel: outcomeLabel(data.outcome) },
  });
  return getTransfer(actor, id);
}

async function targetLocation(actor: Actor, transfer: TransferLean, outcome: ResolvingOutcome, chosen: string | undefined) {
  const place = outcomeEffect(outcome)!.place;
  const id = place === "source" ? String(transfer.fromLocationId)
    : place === "destination" || place === "recorded" ? String(transfer.toLocationId) : chosen;
  if (!id) throw new AppError("Choose where the piece is now", 422);
  if (outcome === "found_elsewhere" && [String(transfer.fromLocationId), String(transfer.toLocationId)].includes(id)) {
    throw new AppError("Use “Found at source location” or “Arrived later at destination” for those locations", 422);
  }
  if (!canAccessLocation(actor, id)) throw new AppError("You can't correct stock at that location", 403);
  const location = await Location.findOne({ _id: oid(id, "location"), active: true }, { name: 1 }).lean();
  if (!location) throw new AppError("Choose an active location", 422);
  return location;
}

function verifyInput(data: z.infer<typeof resolutionInput>) {
  const effect = outcomeEffect(data.outcome)!;
  if (effect.scan && normalizeBarcode(data.verifiedCode) !== data.code) {
    throw new AppError(`Scan or type the barcode on the physical piece to confirm it is ${data.code}`, 422);
  }
  if (data.outcome === "lost" && !data.confirmSearch) {
    throw new AppError("Confirm that the source, the destination and the delivery were searched before writing the piece off", 422);
  }
  return effect;
}

/**
 * Applies one authorised stock correction for a missing piece: a conditional
 * move out of `in_transit` on this transfer, a ledger row, the resolution and an
 * audit row in one transaction. A second submission for the same barcode fails.
 */
export async function resolveMissingPiece(actor: Actor, id: string, input: unknown): Promise<TransferView> {
  if (!can(actor, "transfers.resolve")) throw new AppError("You don't have permission to do this", 403);
  if (!canCorrectStock(actor)) throw new AppError("Only a manager who can approve stock adjustments can confirm inventory corrections", 403);
  const data = resolutionInput.parse(input);
  const effect = verifyInput(data);
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const transfer = await loadTransfer(actor, id, session);
      const progress = assertOpenDiscrepancy(transfer);
      if (!transfer.shortCodes.includes(data.code)) throw new AppError(`${data.code} was not reported missing on this transfer`, 422);
      if (!progress.unresolved.includes(data.code)) throw new AppError(`${data.code} has already been resolved`, 409);
      const location = await targetLocation(actor, transfer, data.outcome, data.locationId);
      const item = await Item.findOne({ code: data.code }).select("status locationId transferId").session(session).lean();
      if (!item || item.status !== "in_transit" || !item.transferId?.equals(transfer._id)) {
        throw new AppError(`${data.code} is no longer in transit on this transfer. Refresh to see its current record.`, 409);
      }
      const label = outcomeLabel(data.outcome);
      await transitionItem(actor, {
        code: data.code,
        expect: { status: "in_transit", locationId: transfer.toLocationId, transferId: transfer._id },
        set: {
          status: effect.toStatus, locationId: location._id, binId: null, transferId: null,
          // A written-off piece can be restored by a later stock count if it turns up.
          missingFrom: effect.toStatus === "missing" ? "available" : null,
        },
        movement: { type: data.outcome === "arrived_late" ? "transfer_receive" : "adjustment", reference: transfer.ref, note: `${label}: ${data.note}` },
      }, session);
      await recordResolution(actor, transfer, data, { location, toStatus: effect.toStatus, closes: progress.unresolved.length === 1 }, session);
    });
  } finally {
    await session.endSession();
  }
  return getTransfer(actor, id);
}

async function recordResolution(
  actor: Actor, transfer: TransferLean, data: z.infer<typeof resolutionInput>,
  change: { location: { _id: Types.ObjectId; name: string }; toStatus: string; closes: boolean }, session: ClientSession,
) {
  const at = new Date();
  const resolution = {
    code: data.code, outcome: data.outcome, fromStatus: "in_transit", toStatus: change.toStatus, locationId: change.location._id,
    note: data.note, by: actor.name, byId: Types.ObjectId.isValid(actor.id) ? new Types.ObjectId(actor.id) : null, at,
  };
  // Resolving the last missing piece also completes the review if nobody recorded one.
  const review = change.closes && !transfer.differencesReviewedAt
    ? { differencesReviewedBy: actor.name, differencesReviewedAt: at, differencesReviewNote: data.note } : {};
  const lateReceipt = data.outcome === "arrived_late";
  const fields = { ...review, ...(lateReceipt ? { "items.$[piece].received": true } : {}) };
  const result = await Transfer.updateOne(
    { _id: transfer._id, status: "received", "resolutions.code": { $ne: data.code } },
    { $push: { resolutions: resolution }, ...(Object.keys(fields).length ? { $set: fields } : {}) },
    { session, ...(lateReceipt ? { arrayFilters: [{ "piece.code": data.code }] } : {}) },
  );
  if (!result.matchedCount) throw new AppError(`${data.code} has already been resolved`, 409);
  await writeAudit(actor, {
    action: "transfer.resolve_discrepancy", entity: "transfer", entityId: String(transfer._id), reference: transfer.ref,
    before: { code: data.code, status: "in_transit", locationId: String(transfer.toLocationId), transferRef: transfer.ref },
    after: {
      code: data.code, outcome: data.outcome, outcomeLabel: outcomeLabel(data.outcome), status: change.toStatus,
      locationId: String(change.location._id), locationName: change.location.name, note: data.note, at: at.toISOString(),
      discrepancyResolved: change.closes,
    },
  }, session);
}
