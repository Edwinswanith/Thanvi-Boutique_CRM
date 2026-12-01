import { fail } from "@/lib/api";
import { withGuard } from "@/server/guard";
import { readPhoto } from "@/server/services/files";
import { getTransfer, hasTransferPhoto } from "@/server/services/transfers";

export const GET = withGuard<{ id: string; photoId: string }>("transfers.view", async (_req, { actor, params }) => {
  const transfer = await getTransfer(actor, params.id);
  if (!(await hasTransferPhoto(transfer, params.photoId))) return fail("Photo not found", 404);
  const { stream, contentType } = await readPhoto(params.photoId);
  return new Response(stream, { headers: { "Content-Type": contentType, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
});
