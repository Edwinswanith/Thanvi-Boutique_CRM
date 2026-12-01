import type { NextRequest } from "next/server";
import { ok } from "@/lib/api";
import { withGuard, type RouteContext } from "@/server/guard";
import { searchAvailableTransferProducts } from "@/server/services/transferProducts";
import { searchTransferProducts } from "@/server/services/transfers";

const searchRequest = withGuard("transfers.create", async (req, { actor }) =>
  ok(await searchTransferProducts(actor, Object.fromEntries(req.nextUrl.searchParams))),
);
const searchDirect = withGuard("transfers.direct", async (req, { actor }) =>
  ok(await searchAvailableTransferProducts(actor, Object.fromEntries(req.nextUrl.searchParams))),
);

export function GET(req: NextRequest, context: RouteContext<Record<string, never>>) {
  const handler = req.nextUrl.searchParams.get("mode") === "direct" ? searchDirect : searchRequest;
  return handler(req, context);
}
