import { ok, readJson } from "@/lib/api";
import { withGuard } from "@/server/guard";
import { createUser, listUsers } from "@/server/services/users";

export const GET = withGuard("system.users.view", async (_req, { actor }) => ok(await listUsers(actor)));

export const POST = withGuard("system.users.create", async (req, { actor }) =>
  ok(await createUser(actor, await readJson(req)), { status: 201 }),
);
