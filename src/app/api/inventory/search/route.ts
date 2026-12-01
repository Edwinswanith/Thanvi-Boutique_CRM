import { ok } from "@/lib/api";
import { withGuard } from "@/server/guard";
import { searchInventory } from "@/server/services/inventorySearch";

/** Unified, read-only Stock search: piece barcode, SKU or product name. */
export const GET = withGuard("inventory.view", async (req, { actor }) => {
  const params = req.nextUrl.searchParams;
  return ok(await searchInventory(actor, { q: params.get("q") ?? "", page: params.get("page") ?? undefined }));
});
