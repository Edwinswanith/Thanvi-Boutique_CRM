import { fail, ok } from "@/lib/api";
import { withGuard } from "@/server/guard";
import { addMissingProductPhoto } from "@/server/services/productInventory";

export const POST = withGuard<{ id: string }>("products.edit", async (req, { actor, params }) => {
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return fail("Choose a product photo.", 422);
  return ok(await addMissingProductPhoto(actor, params.id, file), { status: 201 });
});
