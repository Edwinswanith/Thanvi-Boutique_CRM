import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { E2E_USERS } from "./users";

test("request quantities follow source stock and a stale approval is blocked", async ({ browser, baseURL }) => {
  const [owner, manager, head] = await Promise.all(
    Array.from({ length: 3 }, () => browser.newPage({ baseURL })),
  );
  const origin = baseURL!;
  async function api<T>(page: Page, method: "GET" | "POST", url: string, data?: unknown): Promise<T> {
    const response = await page.request.fetch(url, { method, headers: { origin }, data });
    expect(response.ok(), `${method} ${url}`).toBe(true);
    return (await response.json()).data as T;
  }
  async function login(page: Page, user: "owner" | "manager" | "head") {
    const { email, password } = E2E_USERS[user];
    await api(page, "POST", "/api/auth/login", { email, password });
  }
  try {
    await login(owner, "owner");
    const locations = await api<{ code: string; id: string }[]>(owner, "GET", "/api/locations");
    const id = (code: string) => locations.find((location) => location.code === code)!.id;
    const [vendor] = await api<{ id: string }[]>(owner, "GET", "/api/vendors");
    const upload = await owner.request.post("/api/uploads", {
      headers: { origin },
      multipart: { file: { name: "request-saree.jpg", mimeType: "image/jpeg", buffer: readFileSync("seed-assets/demo-sarees/raga-silk-warm-blue.jpg") } },
    });
    expect(upload.status()).toBe(201);
    const photoId = (await upload.json()).data.id;
    const receipt = await api<{ productId: string; sku: string; codes: string[] }>(owner, "POST", "/api/inventory/receive", {
      name: "Request quantity silk saree", category: "Silk saree", hsn: "5007", mrp: 2000, quantity: 5,
      vendorId: vendor.id, locationId: id("GD2"), photoIds: [photoId],
    });

    await login(manager, "manager");
    await manager.goto("/admin/transfers?mode=request");
    const source = manager.getByLabel("Request from (godown)");
    const search = manager.getByLabel("Search product by SKU or name");
    const send = manager.getByRole("button", { name: "Send request", exact: true });
    await source.selectOption(id("GD1"));
    await search.fill(receipt.sku);
    await expect(manager.getByRole("button", { name: /Request quantity silk saree.*Out of stock at Godown 1/ })).toBeDisabled();
    await source.selectOption(id("GD2"));
    const option = manager.getByRole("button", { name: /Request quantity silk saree.*5 pieces available at Godown 2/ });
    await expect(option).toBeEnabled();
    await expect.poll(() => option.locator("img").evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    await option.click();

    const quantity = manager.getByRole("spinbutton", { name: "Quantity", exact: true });
    const increase = manager.getByRole("button", { name: /Increase quantity for/ });
    await expect(quantity).toHaveAttribute("max", "5");
    await expect(manager.getByText("Request 1 to 5 pieces", { exact: true })).toBeVisible();
    for (const invalid of ["0", "-1", "1.5"]) {
      await quantity.fill(invalid);
      await expect(manager.getByText("Enter a positive whole number.", { exact: true })).toBeVisible();
      await expect(send).toBeDisabled();
    }
    await quantity.fill("14");
    await expect(manager.getByText("Only 5 pieces are available at Godown 2. Reduce the requested quantity to continue.", { exact: true })).toBeVisible();
    await expect(send).toBeDisabled();
    await quantity.fill("4");
    await increase.click();
    await expect(quantity).toHaveValue("5");
    await expect(increase).toBeDisabled();
    await expect(send).toBeEnabled();
    await expect(manager.getByTestId("transfer-summary")).toContainText("Godown 2 → Shop 1");
    await expect(manager.getByTestId("transfer-summary")).toContainText("1 design · 5 pieces requested");

    await source.selectOption(id("GD1"));
    await expect(manager.getByText("Out of stock at Godown 1", { exact: true })).toBeVisible();
    await expect(quantity).toHaveValue("5");
    await expect(send).toBeDisabled();
    await source.selectOption(id("GD2"));
    await expect(send).toBeEnabled();
    await expect(quantity).toHaveValue("5");
    await manager.getByRole("button", { name: "Add product" }).click();
    await search.fill(receipt.sku);
    await expect(manager.getByRole("button", { name: /Request quantity silk saree.*Already in this request/ })).toBeDisabled();
    await manager.getByRole("button", { name: "Remove line", exact: true }).last().click();
    await manager.getByRole("button", { name: /Decrease quantity for/ }).click();
    await expect(quantity).toHaveValue("4");
    await quantity.fill("3");
    await send.click();
    await expect(manager).toHaveURL(/\/admin\/transfers\/[a-f0-9]{24}$/);
    const url = new URL(manager.url()).pathname;

    await login(head, "head");
    await head.goto(url);
    const approve = head.getByRole("button", { name: "Approve request", exact: true });
    await expect(approve).toBeEnabled();
    const outgoing = await api<{ id: string }>(owner, "POST", "/api/transfers", {
      direct: true, fromLocationId: id("GD2"), toLocationId: id("SH2"),
    });
    await api(owner, "POST", `/api/transfers/${outgoing.id}/dispatch`, { codes: receipt.codes.slice(0, 3) });
    await approve.click();
    await expect(head.getByText("Insufficient stock.", { exact: true })).toBeVisible();
    await expect(head.getByText("2 available at Godown 2", { exact: true })).toBeVisible();
    await expect(head.getByText("1 piece short", { exact: true })).toBeVisible();
    await expect(approve).toBeDisabled();
    await expect(head.getByRole("button", { name: "Reject request", exact: true })).toBeEnabled();
    expect(await api(head, "GET", url.replace("/admin/", "/api/"))).toMatchObject({ status: "requested", lines: [{ qty: 3 }], reservedAt: null });
  } finally {
    await Promise.all([owner.close(), manager.close(), head.close()]);
  }
});
