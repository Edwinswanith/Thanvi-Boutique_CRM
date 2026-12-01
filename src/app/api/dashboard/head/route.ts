import { ok } from "@/lib/api";
import { objectId } from "@/lib/validation/inventory";
import { withGuard } from "@/server/guard";
import { getHeadHome } from "@/server/services/headHome";

export const GET = withGuard("dashboard.view", async (req, { actor }) => {
  const location = objectId.optional().parse(req.nextUrl.searchParams.get("location") ?? undefined);
  const response = ok(await getHeadHome(actor, location));
  response.headers.set("Cache-Control", "private, no-store");
  return response;
});
