import { ok, readJson } from "@/lib/api";
import { withGuard } from "@/server/guard";
import { recordReprint } from "@/server/services/labelReprints";

/** Confirms a reprint of existing codes and records it in the audit history. Never creates codes or stock. */
export const POST = withGuard("inventory.view", async (req, { actor }) => ok(await recordReprint(actor, await readJson(req))));
