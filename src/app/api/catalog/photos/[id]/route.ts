import { withGuard } from "@/server/guard";
import { photoResponse } from "@/server/services/photoVariants";

/** Lets content editors preview any photo (including drafts) without inventory access. */
export const GET = withGuard<{ id: string }>("catalog.view", async (req, { params }) => photoResponse(req, params.id));
