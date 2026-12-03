import { ok, readJson } from "@/lib/api";
import { withGuard } from "@/server/guard";
import { moveItemToBin } from "@/server/services/items";

export const PATCH = withGuard<{ code: string }>("inventory.edit", async (req, { actor, params }) =>
  ok(await moveItemToBin(actor, params.code, await readJson(req))),
);
