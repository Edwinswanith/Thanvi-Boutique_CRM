import { expect, test, type Page } from "@playwright/test";
import { E2E_USERS } from "./users";

async function available(page: Page, slug: string) {
  const response = await page.request.get(`/api/shop/products?slugs=${slug}`);
  expect(response.ok()).toBe(true);
  return (await response.json()).data[0].availableQuantity as number;
}

async function reviewCheckout(page: Page, slug: string, name: string, cod = false) {
  await page.goto(`/shop/sarees/${slug}`);
  await page.getByRole("button", { name: "BUY NOW", exact: true }).click();
  await page.getByRole("link", { name: "Checkout", exact: true }).click();
  for (const [label, value] of Object.entries({
    "Full name": name, Email: "qa@example.test", Phone: "9000000000", "Street address": "1 Test Street",
    City: "Chennai", "PIN code": "600001",
  })) await page.getByLabel(label).fill(value);
  await page.getByRole("combobox", { name: "State", exact: true }).selectOption("Tamil Nadu");
  if (cod) await page.getByRole("radio", { name: "Cash on delivery" }).check();
  await page.getByRole("button", { name: "Review shipping and GST" }).click();
  await expect(page.getByRole("button", { name: "Place test order" })).toBeEnabled();
}

test("a staff cancellation returns a COD order's piece to the shop", async ({ page }) => {
  const slug = "pochampally-pattu-cadet-grey";
  const before = await available(page, slug);
  await reviewCheckout(page, slug, "Cancellation QA", true);
  await expect(page.getByText("Shipping before GST", { exact: true })).toBeVisible();
  await expect(page.getByText("CGST", { exact: true })).toBeVisible();
  expect(await available(page, slug)).toBe(before);
  await page.getByRole("button", { name: "Place test order" }).click();
  await expect(page.getByRole("heading", { name: "Test order confirmed" })).toBeVisible();
  expect(await available(page, slug)).toBe(before - 1);
  const invoice = page.getByRole("link", { name: "View test invoice" });
  const invoiceUrl = (await invoice.getAttribute("href"))!;
  expect((await page.request.get(invoiceUrl.split("?")[0])).status()).toBe(404);
  await invoice.click();
  await expect(page.getByRole("heading", { name: "Test invoice", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Print test invoice" })).toBeVisible();
  await page.goto("/shop/bag");
  await expect(page.getByText("Your bag is empty")).toBeVisible();

  await page.goto("/login");
  await page.getByLabel("Email").fill(E2E_USERS.owner.email);
  await page.getByLabel("Password").fill(E2E_USERS.owner.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByRole("heading", { name: "Website orders", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Website orders" }).getByText("Payment pending", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Online orders", exact: true }).click();
  const order = page.getByRole("row").filter({ hasText: "Cancellation QA" });
  await expect(order.getByRole("link", { name: "Test invoice", exact: true })).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await order.getByRole("button", { name: "Cancel order", exact: true }).click();
  await expect(order.getByText("cancelled", { exact: true })).toBeVisible();
  await expect(order.getByRole("button", { name: "Cancel order", exact: true })).toHaveCount(0);
  expect(await available(page, slug)).toBe(before);
});

test("a lost checkout response can be retried and Godown 2 can fulfil the order", async ({ page }) => {
  const slug = "kota-cotton-forest-green";
  const before = await available(page, slug);
  await reviewCheckout(page, slug, "Fulfilment QA");

  let number = "";
  await page.route("**/api/shop/orders", async (route) => {
    const submitted = await route.fetch();
    expect(submitted.ok()).toBe(true);
    number = (await submitted.json()).data.orderNumber;
    await route.abort("failed");
  }, { times: 1 });
  const place = page.getByRole("button", { name: "Place test order" });
  await place.click();
  await expect(page.getByRole("alert")).toContainText("Network error");
  expect(await available(page, slug)).toBe(before - 1);
  await place.click();
  await expect(page.getByRole("heading", { name: "Test order confirmed" })).toBeVisible();
  await expect(page.getByText(`Order ${number}`, { exact: true })).toBeVisible();
  expect(await available(page, slug)).toBe(before - 1);

  await page.goto("/login");
  await page.getByLabel("Email").fill(E2E_USERS.godownDistribution.email);
  await page.getByLabel("Password").fill(E2E_USERS.godownDistribution.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const orderLink = page.getByRole("region", { name: "Online orders" }).getByRole("link", { name: new RegExp(number) });
  await expect(orderLink).toContainText("Ready to pick");
  await orderLink.click();
  await expect(page.getByText("Fulfilment QA", { exact: true })).toBeVisible();
  await expect(page.getByText("1 Test Street", { exact: true })).toBeVisible();
  await expect(page.getByText("Dummy payment recorded", { exact: true })).toBeVisible();
  const pack = page.getByRole("button", { name: "Confirm packed" });
  await expect(pack).toBeDisabled();
  const code = await page.getByRole("list", { name: "Kota Cotton Saree barcodes" }).getByRole("listitem").locator(".code").innerText();
  const scan = page.getByRole("textbox", { name: "Order piece barcode" });
  await scan.fill(code);
  await scan.press("Enter");
  await expect(pack).toBeEnabled();
  await pack.click();
  await expect(page.getByRole("heading", { name: "Record shipment" })).toBeVisible();
  await page.getByLabel("Courier", { exact: true }).fill("Test courier");
  await page.getByLabel("Tracking or consignment number").fill("QA-SHIPMENT");
  await page.getByRole("button", { name: "Review dispatch" }).click();
  await page.getByRole("dialog", { name: "Confirm dispatch" }).getByRole("button", { name: "Confirm dispatch" }).click();
  await expect(page.getByText("QA-SHIPMENT", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Mark delivered" }).click();
  await expect(page.getByText("Delivered", { exact: true })).toBeVisible();
  const piece = await page.request.get(`/api/items/${encodeURIComponent(code)}?history=0`);
  expect(piece.ok()).toBe(true);
  expect((await piece.json()).data.item.status).toBe("sold");
  expect(await available(page, slug)).toBe(before - 1);
});
