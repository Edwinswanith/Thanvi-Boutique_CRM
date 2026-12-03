import { ok, readJson } from "@/lib/api";
import { withGuard } from "@/server/guard";
import { validateStockCountScan } from "@/server/services/stockCounts";

export const POST = withGuard<{ id: string }>("counts.edit", async (request, { actor, params }) =>
  ok(await validateStockCountScan(actor, params.id, await readJson(request))),
);
