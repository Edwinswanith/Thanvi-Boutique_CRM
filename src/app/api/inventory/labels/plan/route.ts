import { ok, readJson } from "@/lib/api";
import { withGuard } from "@/server/guard";
import { planReprint } from "@/server/services/labelReprints";

/** Read-only: which selected labels can be reprinted. The service also requires label-print permission. */
export const POST = withGuard("inventory.view", async (req, { actor }) => ok(await planReprint(actor, await readJson(req))));
