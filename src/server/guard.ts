import type { NextRequest } from "next/server";
import { fail, handleError } from "@/lib/api";
import type { Permission } from "@/lib/rbac/permissions";
import { can, type Actor } from "@/server/actor";
import { currentActor } from "@/server/auth/actor";

export interface RouteContext<P> {
  params: Promise<P>;
}

type Handler<P> = (req: NextRequest, ctx: { actor: Actor; params: P }) => Promise<Response>;

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** Rejects cross-site mutating requests (defence in depth alongside sameSite cookies). */
function sameOrigin(req: NextRequest): boolean {
  if (!MUTATING.has(req.method)) return true;
  const origin = req.headers.get("origin");
  if (!origin) return false;
  try {
    return new URL(origin).host === req.headers.get("host");
  } catch {
    return false;
  }
}

/**
 * Wraps a route handler: checks origin, session, active user and permission,
 * and converts thrown errors into the standard API envelope.
 */
export function withGuard<P = Record<string, never>>(permission: Permission | readonly Permission[], handler: Handler<P>) {
  return async (req: NextRequest, ctx: RouteContext<P>): Promise<Response> => {
    const measure = process.env.THANVI_SERVER_TIMING === "1";
    const start = measure ? performance.now() : 0;
    try {
      if (!sameOrigin(req)) return fail("Cross-origin request blocked", 403);
      const actor = await currentActor();
      if (!actor) return fail("Please sign in", 401);
      const allowed = typeof permission === "string" ? can(actor, permission) : permission.some((grant) => can(actor, grant));
      if (!allowed) return fail("You don't have permission to do this", 403);
      const authorized = measure ? performance.now() : 0;
      const response = await handler(req, { actor, params: await ctx.params });
      if (measure) {
        const end = performance.now();
        response.headers.set("Server-Timing", "auth;dur=" + (authorized - start).toFixed(1) + ", service;dur=" + (end - authorized).toFixed(1));
        if (end - start >= 400) {
          console.info("[slow-api]", { method: req.method, permission, status: response.status, ms: Math.round(end - start) });
        }
      }
      return response;
    } catch (err) {
      return handleError(err);
    }
  };
}

export { sameOrigin };
