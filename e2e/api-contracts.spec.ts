import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type APIRequestContext, type APIResponse } from "@playwright/test";
import type { ApiEnvelope } from "../src/lib/api";
import { E2E_USERS } from "./users";

const apiDir = path.resolve("src/app/api");
const missingId = "000000000000000000000001";
const publicRoutes: Readonly<Record<string, number>> = {
  "POST /api/auth/login": 422,
  "POST /api/auth/logout": 200,
  "GET /api/media/[id]": 404,
  "POST /api/shop/cart": 422,
  "POST /api/shop/checkout-quote": 422,
  "POST /api/shop/orders": 422,
  "GET /api/shop/products": 200,
  "POST /api/webhooks/razorpay": 401,
};

async function payload<T>(response: APIResponse, status = 200): Promise<T> {
  const body = (await response.json()) as ApiEnvelope<T>;
  expect(response.status(), `${response.url()} ${body.error ?? ""}`).toBe(status);
  expect(body).toMatchObject({ success: true, error: null });
  return body.data as T;
}

async function signIn(request: APIRequestContext, origin: string, who: keyof typeof E2E_USERS) {
  const { email, password } = E2E_USERS[who];
  await payload(await request.post("/api/auth/login", { headers: { origin }, data: { email, password } }));
}

test("every API method responds with its public or signed-out contract", async ({ request, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  const routes = readdirSync(apiDir, { recursive: true, encoding: "utf8" })
    .filter((file) => path.basename(file) === "route.ts")
    .flatMap((file) => {
      const route = "/api/" + path.dirname(file).split(path.sep).join("/");
      const source = readFileSync(path.join(apiDir, file), "utf8");
      return Array.from(source.matchAll(/^export (?:const|(?:async )?function) (GET|POST|PATCH|PUT|DELETE)\b/gm),
        ([, method]) => ({ method, route }));
    });
  expect(routes.length).toBeGreaterThanOrEqual(81);
  for (const { method, route } of routes) {
    const actions = route.endsWith("/[action]")
      ? ["approve", "reject", "cancel", "plan", "scan", "dispatch", "verify-receipt", "receive", "review", "investigate", "resolve", "unknown-action"]
      : [""];
    for (const action of actions) {
      const url = route.replace("[action]", action).replace(/\[[^\]]+\]/g, missingId);
      const status = action === "unknown-action" ? 404 : publicRoutes[`${method} ${route}`] ?? 401;
      const res = await request.fetch(url, { method, headers: { origin }, ...(method === "GET" ? {} : { data: {} }) });
      expect(res.status(), `${method} ${url}`).toBe(status);
      expect(await res.json(), `${method} ${url}`).toMatchObject(status < 400
        ? { success: true, error: null }
        : { success: false, data: null, error: expect.any(String) });
    }
  }
});

test("setup APIs save location, permissions, numbering and user changes", async ({ request, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  const headers = { origin };
  await signIn(request, origin, "superAdmin");
  const location = await payload<{ id: string }>(await request.post("/api/locations", {
    headers, data: { code: "APITEST", name: "API test store", type: "store", invoicePrefix: "APITEST-" },
  }), 201);
  await payload(await request.patch("/api/locations/" + location.id, { headers, data: { city: "Chennai" } }));
  expect(await payload(await request.get("/api/locations"))).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: location.id, city: "Chennai" }),
  ]));

  const role = await payload<{ id: string }>(await request.post("/api/roles", { headers, data: { name: "API test staff" } }), 201);
  await payload(await request.patch("/api/roles/" + role.id, { headers, data: { permissions: ["inventory.view"] } }));
  expect(await payload(await request.get("/api/roles"))).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: role.id, permissions: ["inventory.view"] }),
  ]));
  const user = await payload<{ id: string }>(await request.post("/api/users", { headers, data: {
    name: "API test user", email: "api-staff@thanvi.test", password: E2E_USERS.manager.password,
    roleId: role.id, locationIds: [location.id],
  } }), 201);
  await payload(await request.patch("/api/users/" + user.id, { headers, data: { phone: "+919000012345" } }));
  expect(await payload(await request.get("/api/users"))).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: user.id, phone: "+919000012345" }),
  ]));
  expect((await request.delete("/api/roles/" + role.id, { headers })).status()).toBe(409);
  await payload(await request.delete("/api/users/" + user.id, { headers }));
  expect(await payload(await request.get("/api/users"))).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: user.id, active: false }),
  ]));
  const unused = await payload<{ id: string }>(await request.post("/api/roles", { headers, data: { name: "API test unused role" } }), 201);
  await payload(await request.delete("/api/roles/" + unused.id, { headers }));
  const series = await payload<{ key: string; prefix: string; padding: number }[]>(await request.get("/api/number-series"));
  const branchSeries = series.find((each) => each.prefix === "APITEST-");
  expect(branchSeries).toBeDefined();
  await payload(await request.patch("/api/number-series/" + encodeURIComponent(branchSeries!.key), {
    headers, data: { prefix: "APITEST-", padding: branchSeries!.padding, next: 23 },
  }));
  expect(await payload(await request.get("/api/number-series"))).toEqual(expect.arrayContaining([
    expect.objectContaining({ key: branchSeries!.key, next: 23 }),
  ]));
  expect((await request.get("/api/catalog")).status()).toBe(403);
  await payload(await request.post("/api/auth/logout", { headers }));
  expect((await request.get("/api/me")).status()).toBe(401);
});

test("owner APIs validate malformed writes and persist GST and vendor payments", async ({ request, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  const headers = { origin };
  await signIn(request, origin, "owner");
  const malformed = await request.post("/api/vendors", { headers: { ...headers, "Content-Type": "application/json" }, data: "{" });
  expect(malformed.status()).toBe(400);
  expect(await malformed.json()).toMatchObject({ success: false, data: null, error: "Request body must contain valid JSON" });

  const rule = { name: "API GST check", hsnPrefixes: ["990001"], slabs: [{ upTo: null, rate: 18 }], active: false };
  const { id } = await payload<{ id: string }>(await request.post("/api/tax-rules", { headers, data: rule }), 201);
  await payload(await request.patch("/api/tax-rules/" + id, { headers, data: { ...rule, status: "approved" } }));
  expect(await payload(await request.get("/api/tax-rules"))).toEqual(expect.arrayContaining([
    expect.objectContaining({ id, status: "approved", slabs: rule.slabs }),
  ]));
  expect((await request.patch("/api/tax-rules/invalid-id", { headers, data: rule })).status()).toBe(400);
  const settings = await payload<Record<string, unknown>>(await request.get("/api/settings/invoice"));
  await payload(await request.put("/api/settings/invoice", { headers, data: { ...settings, footer: "API test footer" } }));
  expect(await payload(await request.get("/api/settings/invoice"))).toMatchObject({ footer: "API test footer" });

  const registered = await payload<{ id: string }>(await request.post("/api/vendors", { headers, data: { name: "API test supplier" } }), 201);
  const locations = await payload<{ id: string; code: string }[]>(await request.get("/api/locations"));
  const locationId = locations.find((location) => location.code === "GD1")!.id;
  const bin = await payload<{ id: string }>(await request.post("/api/bins", {
    headers, data: { code: "APIBIN", locationId },
  }), 201);
  const grid = { locationId, prefix: "APIRACK", racks: 2, shelves: 2 };
  expect(await payload(await request.post("/api/bins/grid", { headers, data: grid }))).toMatchObject({ created: 4 });
  expect(await payload(await request.post("/api/bins/grid", { headers, data: grid }))).toMatchObject({ created: 0 });
  const receipt = await payload<{ receiptRef: string; productId: string; codes: string[] }>(await request.post("/api/inventory/receive", { headers, data: {
    vendorId: registered.id, locationId, binId: bin.id, name: "API payment test saree", category: "Silk saree",
    hsn: "5007", quantity: 2, mrp: 1200, costPrice: 400,
  } }), 201);
  expect(receipt.codes).toHaveLength(2);
  const receiptUrl = "/api/inventory/receipts/" + receipt.receiptRef;
  expect(await payload(await request.get(receiptUrl))).toMatchObject({ codes: receipt.codes, binCodes: ["APIBIN"] });
  expect(await payload(await request.post("/api/inventory/labels/plan", { headers, data: { receiptRef: receipt.receiptRef } })))
    .toMatchObject({ printable: receipt.codes, blocked: [] });
  expect(await payload(await request.post("/api/inventory/labels/reprint", { headers, data: { codes: receipt.codes, source: "receipt", receiptRef: receipt.receiptRef } })))
    .toMatchObject({ codes: receipt.codes });
  const inventoryApi = "/api/items/" + encodeURIComponent(receipt.codes[0]);
  await payload(await request.patch(inventoryApi + "/bin", { headers, data: { binId: null } }));
  expect(await payload(await request.get(inventoryApi))).toMatchObject({ item: { status: "available", bin: null } });
  const billsUrl = "/api/payables/bills?vendorId=" + registered.id;
  const [bill] = await payload<{ id: string; pending: number }[]>(await request.get(billsUrl));
  expect(bill.pending).toBe(80_000);
  const billUrl = "/api/payables/bills/" + bill.id;
  await payload(await request.patch(billUrl, { headers, data: { vendorInvoiceNo: "API-PAYMENT-01" } }));
  await payload(await request.post(billUrl + "/payments", { headers, data: { amount: 200, mode: "bank", reference: "API-UTR" } }), 201);
  expect(await payload(await request.get(billUrl))).toMatchObject({
    vendorInvoiceNo: "API-PAYMENT-01", paid: 20_000, pending: 60_000, status: "partial",
    payments: [expect.objectContaining({ amount: 20_000, reference: "API-UTR" })],
  });
});
