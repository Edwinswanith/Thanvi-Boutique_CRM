import { withGuard } from "@/server/guard";
import { photoResponse } from "@/server/services/photoVariants";

export const GET = withGuard<{ id: string }>("inventory.view", async (req, { params }) => photoResponse(req, params.id));
