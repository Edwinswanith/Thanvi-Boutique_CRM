import { ok } from "@/lib/api";
import { withGuard } from "@/server/guard";
import { itemHistory, lookupItem } from "@/server/services/items";

export const GET = withGuard<{ code: string }>("inventory.view", async (request, { actor, params }) => {
  const { code } = params;
  const item = await lookupItem(actor, code);
  if (request.nextUrl.searchParams.get("history") === "0") return ok({ item });
  return ok({ item, history: await itemHistory(actor, code) });
});
