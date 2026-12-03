import { ok, readJson } from "@/lib/api";
import { withGuard } from "@/server/guard";
import { createTransfer, listTransfers } from "@/server/services/transfers";

export const GET = withGuard("transfers.view", async (_req, { actor }) => ok(await listTransfers(actor)));
export const POST = withGuard("transfers.view", async (req, { actor }) => ok(await createTransfer(actor, await readJson(req)), { status: 201 }));
