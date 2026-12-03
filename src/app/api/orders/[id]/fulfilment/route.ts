import { ok } from "@/lib/api";
import { withGuard } from "@/server/guard";
import { updateOnlineFulfilment } from "@/server/services/orderFulfilment";

export const PATCH = withGuard<{ id: string }>(["inventory.view", "orders.edit"], async (request, { actor, params }) => {
  return ok(await updateOnlineFulfilment(actor, params.id, await request.json().catch(() => null)));
});
