import { ok } from "@/lib/api";
import { objectId } from "@/lib/validation/inventory";
import { withGuard } from "@/server/guard";
import { getReceivingHome } from "@/server/services/receivingHome";

export const GET = withGuard("inventory.view", async (req, { actor }) => {
  const location = objectId.optional().parse(req.nextUrl.searchParams.get("location") ?? undefined);
  const response = ok(await getReceivingHome(actor, location));
  response.headers.set("Cache-Control", "private, no-store");
  return response;
});
