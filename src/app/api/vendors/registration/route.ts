import { ok, readJson } from "@/lib/api";
import { withGuard } from "@/server/guard";
import { registerVendor } from "@/server/services/vendors";

export const POST = withGuard("vendors.create", async (req, { actor }) => {
  const result = await registerVendor(actor, await readJson(req));
  return ok(result, { status: result.status === "created" ? 201 : 200 });
});
