import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { ReceiptResult } from "../src/server/services/receiving";
import type { SeriesView } from "../src/server/services/numberSeries";
import { E2E_USERS } from "./users";

async function signIn(page: Page, role: "owner" | "godownReceiving") {
  const { email, password } = E2E_USERS[role];
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/admin$/);
}

async function screenshot(page: Page, name: string) {
  const directory = process.env.THANVI_SKU_SCREENSHOTS_DIR;
  if (directory) {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: path.join(directory, name + ".png"), fullPage: true, animations: "disabled" });
  }
}

async function productFields(page: Page, title: string, quantity: number) {
  await page.getByLabel("Product name").fill(title);
  await page.getByLabel("Category").fill("Silk saree");
  await page.getByLabel("HSN code").fill("5007");
  await page.getByLabel("MRP per piece").fill("1450");
  await page.getByLabel("Pieces received").fill(String(quantity));
}

async function saveReceipt(page: Page, button: string): Promise<ReceiptResult> {
  const saved = page.waitForResponse(res => res.url().endsWith("/api/inventory/receive") && res.request().method() === "POST");
  await page.getByRole("button", { name: button, exact: true }).click();
  const response = await saved;
  const result = await response.json();
  expect(response.status(), result.error ?? "").toBe(201);
  await expect(page.getByTestId("receipt-panel")).toContainText(result.data.receiptRef);
  return result.data;
}

test("Owner enables custom numbering and Godown 1 registers and prints custom pieces", async ({ page, browser, baseURL }) => {
  const owner = await browser.newPage({ baseURL });
  await signIn(owner, "owner");
  const series = async () => ((await (await owner.request.get("/api/number-series")).json()).data as SeriesView[]).find(row => row.key === "sku")!;
  const original = await series();
  try {
    await owner.goto("/admin/settings/numbering");
    await owner.getByLabel("Allow custom product SKUs").check();
    await owner.getByLabel("Allow manual individual barcodes").check();
    await expect(owner.getByLabel("Default numbering method")).toHaveValue("automatic");
    await owner.getByRole("button", { name: "Save SKU & barcode settings" }).click();
    await expect(owner.getByText("Saved", { exact: true })).toBeVisible();
    await screenshot(owner, "owner-numbering-settings");

    await signIn(page, "godownReceiving");
    await page.goto("/admin/inventory/receive");
    const method = page.getByLabel("Numbering method");
    await expect(method).toHaveValue("automatic");
    await expect(page.getByText("Preview", { exact: true })).toBeVisible();
    await expect(page.getByLabel("Custom product SKU")).toHaveCount(0);
    await screenshot(page, "godown-1-automatic-numbering");

    await productFields(page, "Kanchipuram silk, blue border", 3);
    await method.selectOption("custom-sku");
    await page.getByLabel("Custom product SKU").fill("SILK-BLUE-101");
    await expect(page.getByText("SILK-BLUE-101-003", { exact: true })).toBeVisible();
    await screenshot(page, "godown-1-custom-sku");
    const generated = await saveReceipt(page, "Receive & generate codes");
    expect(generated.codes).toEqual(["SILK-BLUE-101-001", "SILK-BLUE-101-002", "SILK-BLUE-101-003"]);
    await page.getByRole("button", { name: "Receive another product" }).click();

    await productFields(page, "Supplier labelled silk", 2);
    await method.selectOption("manual");
    await page.getByLabel("Custom product SKU").fill("SILK-SUPPLIER-25");
    const input = page.getByRole("textbox", { name: "Individual piece barcode" });
    const short = "SUP%41";
    const long = "SUPPLIER-CHENNAI/2026%0001234567890123";
    for (const code of [short, `*${short.toLowerCase()}*`, long]) {
      await input.fill(code);
      await input.press("Enter");
    }
    await expect(page.getByText("2 of 2 pieces entered")).toBeVisible();
    await expect(page.getByText(`Barcode ${short} is already in this receipt.`)).toBeVisible();
    await page.getByRole("button", { name: "Clear scan errors" }).click();
    await page.getByText("Supplier reference (optional)", { exact: true }).click();
    await page.getByLabel("Shared supplier label").fill("8900123456789");
    await expect(page.getByText(/Long barcodes may print too narrowly/)).toBeVisible();
    await expect(page.getByText("Preview", { exact: true })).toBeVisible();
    await screenshot(page, "godown-1-manual-barcodes");
    const received = await saveReceipt(page, "Receive with these barcodes");
    expect(received.codes).toEqual([short, long]);
    await expect(page.getByText("8900123456789", { exact: true })).toBeVisible();

    const printLink = await page.getByRole("link", { name: "Print 2 barcode labels" }).getAttribute("href");
    const labels = await page.context().newPage();
    try {
      await labels.goto(printLink!);
      await expect(labels.getByText(/Some barcodes may print too narrowly/)).toBeVisible();
      for (const code of received.codes) {
        const bars = labels.getByRole("img", { name: `Barcode ${code}` }).locator("svg");
        await expect(bars).toHaveAttribute("preserveAspectRatio", "none");
        expect(Math.abs((await bars.boundingBox())!.height - 9 * 96 / 25.4)).toBeLessThan(1);
        await expect(labels.getByText(code, { exact: true })).toBeVisible();
      }
      for (const label of await labels.locator(".label-sheet > div").all()) {
        const box = (await label.boundingBox())!;
        expect(Math.abs(box.width - 50 * 96 / 25.4)).toBeLessThan(1);
        expect(Math.abs(box.height - 25 * 96 / 25.4)).toBeLessThan(1);
      }
      await screenshot(labels, "code39-50x25-labels");
    } finally { await labels.close(); }

    await page.goto(`/admin/inventory/receipts/${received.receiptRef}`);
    await page.getByRole("button", { name: "Reprint labels from this receipt" }).click();
    await page.getByRole("button", { name: "Reprint 2 barcode labels" }).click();
    const reprint = await page.getByRole("link", { name: "Open print sheet" }).getAttribute("href");
    expect(new URL(reprint!, baseURL).searchParams.get("codes")).toBe(received.codes.join(","));

    for (const code of received.codes) {
      const encoded = encodeURIComponent(code);
      const item = await page.request.get(`/api/items/${encoded}`);
      expect(item.ok()).toBe(true);
      expect((await item.json()).data.item.code).toBe(code);
      await page.goto(`/admin/inventory/items/${encoded}`);
      await expect(page.getByRole("heading", { name: code, exact: true })).toBeVisible();
      await expect(page.getByRole("heading", { name: "History" })).toBeVisible();
    }
  } finally {
    const { next } = await series();
    await owner.request.patch("/api/number-series/sku", { headers: { origin: new URL(baseURL!).origin }, data: {
      prefix: original.prefix, padding: original.padding, next, expectedNext: next, inventoryNumbering: original.inventoryNumbering,
    } });
    await owner.close();
  }
});
