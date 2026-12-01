import { fail, handleError } from "@/lib/api";
import { photoResponse } from "@/server/services/photoVariants";
import { isPublishedPhoto } from "@/server/services/storefront";

/**
 * Public product photos for the storefront. Only photos used by a *published*
 * listing are served, so draft content and internal stock photos stay private.
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    const { id } = await ctx.params;
    if (!(await isPublishedPhoto(id))) return fail("Photo not found", 404);
    return await photoResponse(req, id, true);
  } catch (err) {
    return handleError(err);
  }
}
