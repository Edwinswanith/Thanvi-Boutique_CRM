import { z } from "zod";
import { ok, readJson } from "@/lib/api";
import { withGuard } from "@/server/guard";
import { cancelInvoice } from "@/server/services/invoiceLifecycle";

const cancellation = z.object({ reason: z.string().default("") });

export const POST = withGuard<{ id: string }>("sales.edit", async (req, { actor, params }) => {
  const { reason } = cancellation.parse(req.body ? await readJson(req) : {});
  await cancelInvoice(actor, params.id, reason);
  return ok({ cancelled: true });
});
