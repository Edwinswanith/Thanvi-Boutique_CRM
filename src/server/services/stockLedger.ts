import type { ClientSession, Types } from "mongoose";
import { AppError } from "@/lib/api";
import { Item, type ItemDoc, type ItemStatus } from "@/models/Item";
import { StockMovement, type MovementType } from "@/models/StockMovement";
import type { Actor } from "@/server/actor";

export interface TransitionInput {
  code: string;
  expect: { status: ItemStatus | ItemStatus[]; locationId?: Types.ObjectId | string; orderId?: string; transferId?: Types.ObjectId | string; updatedAt?: Date };
  set: Partial<{
    status: ItemStatus;
    missingFrom: ItemStatus | null;
    locationId: Types.ObjectId | string;
    binId: Types.ObjectId | string | null;
    transferId: Types.ObjectId | string | null;
    invoiceId: Types.ObjectId | string | null;
    orderId: string | null;
  }>;
  movement: { type: MovementType; reference?: string; note?: string };
}

type LedgerActor = Pick<Actor, "name"> & { id: string | null };
export type StockPiece = Pick<ItemDoc, "code" | "locationId" | "binId" | "status"> & { _id: Types.ObjectId };
type StockChange = Omit<TransitionInput, "code">;

function stockFilter(expect: TransitionInput["expect"]) {
  const statuses = Array.isArray(expect.status) ? expect.status : [expect.status];
  return {
    status: { $in: statuses },
    ...(expect.locationId ? { locationId: expect.locationId } : {}),
    ...(expect.orderId ? { orderId: expect.orderId } : {}),
    ...(expect.transferId ? { transferId: expect.transferId } : {}),
    ...(expect.updatedAt ? { updatedAt: expect.updatedAt } : {}),
  };
}

function movementRow(actor: LedgerActor, before: StockPiece, { set, movement }: StockChange) {
  return {
    itemId: before._id,
    code: before.code,
    type: movement.type,
    fromLocationId: before.locationId,
    toLocationId: set.locationId ?? before.locationId,
    fromBinId: before.binId,
    toBinId: set.binId !== undefined ? set.binId : before.binId,
    fromStatus: before.status,
    toStatus: set.status ?? before.status,
    reference: movement.reference ?? "",
    note: movement.note ?? "",
    actorId: actor.id,
    actorName: actor.name,
  };
}

/**
 * Change an item's status or place. Conditional update (so two
 * people can never sell or dispatch the same piece) plus a ledger row, both in
 * the caller's transaction.
 */
export async function transitionItem(actor: LedgerActor, input: TransitionInput, session: ClientSession) {
  const filter = { code: input.code, ...stockFilter(input.expect) };

  const before = await Item.findOneAndUpdate(filter, { $set: input.set }, { session, returnDocument: "before" }).lean();
  if (!before) {
    const current = await Item.findOne({ code: input.code }, { status: 1 }, { session }).lean();
    if (!current) throw new AppError(`Item ${input.code} not found`, 404);
    throw new AppError(`Item ${input.code} is ${current.status.replace("_", " ")} here — cannot ${input.movement.type.replace("_", " ")}`, 409);
  }

  await StockMovement.create([movementRow(actor, before, input)], { session });
  return before;
}

/** Apply one stock change to pieces read in the caller's transaction. */
export async function transitionItems(actor: LedgerActor, pieces: readonly StockPiece[], input: StockChange, session: ClientSession) {
  if (!pieces.length) return;
  const filter = { _id: { $in: pieces.map(({ _id }) => _id) }, ...stockFilter(input.expect) };
  const result = await Item.updateMany(filter, { $set: input.set }, { session });
  if (result.matchedCount !== pieces.length) throw new AppError("Stock changed while saving. Refresh and try again.", 409);
  await StockMovement.insertMany(pieces.map((piece) => movementRow(actor, piece, input)), { session });
}
