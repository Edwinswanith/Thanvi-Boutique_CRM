import type { NextRequest } from "next/server";
import { fail } from "@/lib/api";
import { objectId } from "@/lib/validation/inventory";
import { withGuard, type RouteContext } from "@/server/guard";
import { readPhoto } from "@/server/services/files";
import { photoResponse } from "@/server/services/photoVariants";
import { hasAvailableTransferPhoto } from "@/server/services/transferProducts";
import { hasRequestProductPhoto } from "@/server/services/transfers";

type Params = { photoId: string };

const directPhoto = withGuard<Params>("transfers.direct", async (req, { actor, params }) => {
  const from = objectId.parse(req.nextUrl.searchParams.get("from"));
  const productId = objectId.parse(req.nextUrl.searchParams.get("productId"));
  if (!(await hasAvailableTransferPhoto(actor, from, productId, params.photoId))) return fail("Photo not found", 404);
  const { stream, contentType } = await readPhoto(params.photoId);
  return new Response(stream, { headers: { "Content-Type": contentType, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
});

const requestPhoto = withGuard<Params>("transfers.create", async (req, { actor, params }) => {
  const query = req.nextUrl.searchParams;
  const from = objectId.parse(query.get("from"));
  const to = objectId.parse(query.get("to"));
  const productId = objectId.parse(query.get("productId"));
  if (!(await hasRequestProductPhoto(actor, from, to, productId, params.photoId))) return fail("Photo not found", 404);
  return photoResponse(req, params.photoId);
});

export function GET(req: NextRequest, context: RouteContext<Params>) {
  const photo = req.nextUrl.searchParams.get("mode") === "request" ? requestPhoto : directPhoto;
  return photo(req, context);
}
