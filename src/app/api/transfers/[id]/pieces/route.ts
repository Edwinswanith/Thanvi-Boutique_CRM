import { ok } from "@/lib/api";
import { withGuard } from "@/server/guard";
import { listDispatchPieces } from "@/server/services/transferPicking";

export const GET = withGuard<{ id: string }>("transfers.dispatch", async (req, { actor, params }) => {
  const response = ok(await listDispatchPieces(actor, params.id, Object.fromEntries(req.nextUrl.searchParams)));
  response.headers.set("Cache-Control", "private, no-store");
  return response;
});
