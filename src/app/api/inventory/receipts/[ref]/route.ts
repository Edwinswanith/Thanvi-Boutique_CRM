import { ok } from "@/lib/api";
import { withGuard } from "@/server/guard";
import { getReceiptSummary } from "@/server/services/receipts";

/** Read-only: what a goods receipt registered. Never creates codes or stock. */
export const GET = withGuard<{ ref: string }>("inventory.view", async (_req, { actor, params }) => ok(await getReceiptSummary(actor, params.ref)));
