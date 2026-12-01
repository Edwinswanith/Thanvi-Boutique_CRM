import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { fail, handleError, ok } from "@/lib/api";
import { CART_COOKIE, cartActionSchema, cartIdSchema } from "@/lib/storefront/cart";
import { sameOrigin } from "@/server/guard";
import { changeShopCart } from "@/server/services/shopCart";

export async function POST(req: NextRequest): Promise<Response> {
  if (!sameOrigin(req)) return fail("Cross-origin request blocked.", 403);
  try {
    const action = cartActionSchema.parse(await req.json().catch(() => null));
    const existing = cartIdSchema.safeParse(req.cookies.get(CART_COOKIE)?.value).data;
    const id = existing ?? randomUUID();
    const response = ok(await changeShopCart(id, action));
    response.headers.set("Cache-Control", "private, no-store");
    if (!existing) response.cookies.set(CART_COOKIE, id, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
    });
    return response;
  } catch (error) {
    return handleError(error);
  }
}
