import { ok, readJson } from "@/lib/api";
import { withGuard } from "@/server/guard";
import { previewReceiptNumbering } from "@/server/services/receiving";

export const POST = withGuard("inventory.create", async (request, { actor }) =>
  ok(await previewReceiptNumbering(actor, await readJson(request))));
