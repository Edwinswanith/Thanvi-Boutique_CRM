import { ok, readJson } from "@/lib/api";
import { withGuard } from "@/server/guard";
import { listInvoicePage } from "@/server/services/invoiceLifecycle";
import { createInvoice } from "@/server/services/invoices";

export const GET = withGuard("sales.view", async (req, { actor }) => {
  const params = req.nextUrl.searchParams;
  const { rows, ...meta } = await listInvoicePage(actor, { q: params.get("q") ?? "", page: params.get("page") ?? undefined });
  return ok(rows, { meta });
});
export const POST = withGuard("sales.create", async (req, { actor }) => ok(await createInvoice(actor, await readJson(req)), { status: 201 }));
