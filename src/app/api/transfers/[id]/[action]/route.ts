import type { NextRequest } from "next/server";
import { fail, ok, readJson } from "@/lib/api";
import { withGuard, type RouteContext } from "@/server/guard";
import { resolveMissingPiece, saveInvestigation } from "@/server/services/transferDiscrepancies";
import { RECEIVING_PERMISSIONS } from "@/server/services/transferReceiving";
import { approveTransfer, cancelTransfer, dispatchTransfer, receiveTransfer, rejectTransfer, reviewTransferDifferences, updateDirectPlan, validateDispatchScan, validateReceiptScan } from "@/server/services/transfers";

type P = { id: string; action: string };

const approve = withGuard<P>("transfers.approve", async (_r, { actor, params }) => ok(await approveTransfer(actor, params.id)));
const reject = withGuard<P>("transfers.approve", async (_r, { actor, params }) => ok(await rejectTransfer(actor, params.id)));
const cancel = withGuard<P>("transfers.cancel", async (_r, { actor, params }) => ok(await cancelTransfer(actor, params.id)));
const plan = withGuard<P>("transfers.direct", async (req, { actor, params }) => ok(await updateDirectPlan(actor, params.id, await readJson(req))));
const scan = withGuard<P>("transfers.dispatch", async (req, { actor, params }) => ok(await validateDispatchScan(actor, params.id, await readJson(req))));
const dispatch = withGuard<P>("transfers.dispatch", async (req, { actor, params }) => ok(await dispatchTransfer(actor, params.id, await readJson(req))));
const verifyReceipt = withGuard<P>(RECEIVING_PERMISSIONS, async (req, { actor, params }) => ok(await validateReceiptScan(actor, params.id, await readJson(req))));
const receive = withGuard<P>(RECEIVING_PERMISSIONS, async (req, { actor, params }) => ok(await receiveTransfer(actor, params.id, await readJson(req))));
const review = withGuard<P>("transfers.resolve", async (req, { actor, params }) => ok(await reviewTransferDifferences(actor, params.id, await readJson(req))));

const investigate = withGuard<P>("transfers.resolve", async (req, { actor, params }) => ok(await saveInvestigation(actor, params.id, await readJson(req))));
// The service also requires counts.approve: only stock-adjustment approvers can correct inventory.
const resolve = withGuard<P>("transfers.resolve", async (req, { actor, params }) => ok(await resolveMissingPiece(actor, params.id, await readJson(req))));

const HANDLERS = new Map(Object.entries({
  approve, reject, cancel, plan, scan, dispatch, "verify-receipt": verifyReceipt, receive, review, investigate, resolve,
}));

export async function POST(req: NextRequest, ctx: RouteContext<P>): Promise<Response> {
  const { action } = await ctx.params;
  const handler = HANDLERS.get(action);
  return handler ? handler(req, ctx) : fail("Unknown action", 404);
}
