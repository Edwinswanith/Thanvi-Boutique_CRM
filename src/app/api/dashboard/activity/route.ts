import { ok } from "@/lib/api";
import { objectId } from "@/lib/validation/inventory";
import { withGuard } from "@/server/guard";
import { getDashboardActivity } from "@/server/services/dashboardActivity";

export const GET = withGuard(["transfers.view", "inventory.view"], async (req, { actor }) => {
  const location = objectId.optional().parse(req.nextUrl.searchParams.get("location") ?? undefined);
  const response = ok(await getDashboardActivity(actor, location));
  response.headers.set("Cache-Control", "private, no-store");
  return response;
});
