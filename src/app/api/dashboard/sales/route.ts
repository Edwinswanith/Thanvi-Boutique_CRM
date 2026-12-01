import { ok } from "@/lib/api";
import { objectId } from "@/lib/validation/inventory";
import { withGuard } from "@/server/guard";
import { getSalesHome } from "@/server/services/salesHome";

export const GET = withGuard("sales.view", async (req, { actor }) => {
  const location = objectId.optional().parse(req.nextUrl.searchParams.get("location") ?? undefined);
  const response = ok(await getSalesHome(actor, location));
  response.headers.set("Cache-Control", "private, no-store");
  return response;
});
