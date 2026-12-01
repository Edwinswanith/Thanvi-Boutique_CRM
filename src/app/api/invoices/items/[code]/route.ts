import { ok } from "@/lib/api";
import { withGuard } from "@/server/guard";
import { scanBillPiece } from "@/server/services/invoicePieces";

export const GET = withGuard<{ code: string }>("sales.create", async (req, { actor, params }) =>
  ok(await scanBillPiece(actor, params.code, req.nextUrl.searchParams.get("location") ?? "")),
);
