import { ok } from "@/lib/api";
import { objectId } from "@/lib/validation/inventory";
import { withGuard } from "@/server/guard";
import { getGodownHome } from "@/server/services/godownHome";

export const GET = withGuard("transfers.view", async (req, { actor }) => {
  const location = objectId.optional().parse(req.nextUrl.searchParams.get("location") ?? undefined);
  const response = ok(await getGodownHome(actor, location));
  response.headers.set("Cache-Control", "private, no-store");
  return response;
});
