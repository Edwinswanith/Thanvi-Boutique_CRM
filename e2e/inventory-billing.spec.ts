import { expect, test, type Page } from "@playwright/test";
import { E2E_USERS } from "./users";

async function signIn(page: Page, role: keyof typeof E2E_USERS = "owner") {
  await page.goto("/login");
  await page.getByLabel("Email").fill(E2E_USERS[role].email);
  await page.getByLabel("Password").fill(E2E_USERS[role].password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/admin$/, { timeout: 45_000 });
}

async function scan(page: Page, code: string, label = "Barcode, SKU or product name") {
  await page.getByRole("textbox", { name: label, exact: true }).fill(code);
  await page.getByRole("textbox", { name: label, exact: true }).press("Enter");
}

async function fixtureStock(page: Page) {
  const origin = new URL(page.url()).origin;
  async function read<T>(url: string): Promise<T> {
    const response = await page.request.get(url);
    expect(response.ok()).toBe(true);
    return (await response.json()).data;
  }
  async function write<T>(url: string, data: object, method = "POST"): Promise<T> {
    const response = await page.request.fetch(url, { method, data, headers: { origin } });
    const result = await response.json();
    expect(response.ok(), result.error).toBe(true);
    return result.data;
  }
  const [locations, vendors] = await Promise.all([
    read<{ code: string; id: string }[]>("/api/locations"),
    read<{ name: string; id: string }[]>("/api/vendors"),
  ]);
  const location = (code: string) => locations.find((entry) => entry.code === code)!.id;
  const vendor = vendors.find((entry) => entry.name === "Demo catalog") ?? vendors[0];
  const receive = (name: string, locationId: string, quantity: number) => write<{ sku: string; codes: string[] }>("/api/inventory/receive", {
    name, category: "Silk saree", hsn: "5007", mrp: 2400, quantity, locationId, vendorId: vendor.id,
  });
  const item = (code: string) => read<{ item: { status: string; location: { code: string } } }>(`/api/items/${encodeURIComponent(code)}?history=0`);
  return { read, write, location, receive, item };
}

test("receive → shelve → scan → transfer → bill → sold", async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page);

  // 1. Map Godown 1 into racks & shelves
  await page.goto("/admin/inventory/storage");
  await page.getByLabel("Racks").fill("2");
  await page.getByLabel("Shelves each").fill("2");
  await page.getByRole("button", { name: "Create grid" }).click();
  await expect(page.getByText(/new bin\(s\) created/)).toBeVisible();
  await expect(page.getByText("R1-S1")).toBeVisible();

  // 2. Vendor
  await page.goto("/admin/inventory/vendors");
  await page.getByRole("button", { name: "+ Add vendor" }).click();
  await page.getByLabel("Vendor / business name").fill("Kanchi Weavers");
  await page.getByRole("button", { name: "Save vendor", exact: true }).click();
  await expect(page.getByRole("cell", { name: "Kanchi Weavers" })).toBeVisible();

  // 3. Receive 2 pieces into GD1 / R1-S1
  await page.goto("/admin/inventory/receive");
  await page.getByLabel("Product name").fill("Kanchipuram silk saree");
  await page.getByLabel("Category").fill("Silk saree");
  await page.getByLabel("HSN code").fill("5007");
  await page.getByLabel("Pieces received").fill("2");
  await page.getByLabel("MRP per piece (₹)").fill("10500");
  await expect(page.getByLabel("Put away into bin").locator("option", { hasText: "R1-S1" })).toHaveCount(1);
  await page.getByLabel("Put away into bin").selectOption({ label: "R1-S1" });
  await page.getByRole("button", { name: "Receive & generate codes" }).click();
  const codeItem = page.getByRole("list", { name: "Generated barcodes" }).locator("li > .code").first();
  await expect(codeItem).toHaveText(/-001$/);
  const code = (await codeItem.textContent())!.trim();

  // 4. Scan: where is it?
  await page.goto("/admin/inventory");
  await scan(page, code);
  const details = page.getByRole("article", { name: "Piece details" });
  await expect(details.getByText("Godown 1", { exact: true })).toBeVisible();
  await expect(details.getByText("R1-S1", { exact: true })).toBeVisible();

  // 5. Direct transfer GD1 → SH1, dispatch and receive by scanning
  await page.goto("/admin/transfers");
  await page.getByRole("tab", { name: "Send stock directly" }).click();
  await page.getByLabel("Send from").selectOption({ label: "GD1 · Godown 1" });
  const scanDirectly = page.getByRole("button", { name: "Scan pieces directly" });
  await expect(scanDirectly).toBeDisabled();
  await page.getByLabel("Destination — applies to all pieces").selectOption({ label: "SH1 · Shop 1" });
  await expect(page.getByLabel("Transfer reason").locator("option", { hasText: "Online stock allocation" })).toHaveCount(0);
  await expect(scanDirectly).toBeDisabled();
  await page.getByLabel("Transfer reason").selectOption({ label: "Other" });
  await expect(scanDirectly).toBeDisabled();
  await page.getByLabel("Specify reason").fill("Window display");
  await expect(page.getByTestId("transfer-summary")).toContainText("GD1 Godown 1 → SH1 Shop 1 · Other — Window display");
  await page.getByLabel("Transfer reason").selectOption({ label: "Stock replenishment" });
  await expect(page.getByLabel("Specify reason")).toBeHidden();
  await page.getByLabel("Additional notes (optional)").fill("Front rack");
  await scanDirectly.click();
  await expect(page).toHaveURL(/\/admin\/transfers\/[a-f0-9]{24}/);
  await expect(page.getByTestId("transfer-reason")).toHaveText("Stock replenishment");
  await expect(page.getByText("Front rack")).toBeVisible();
  await scan(page, code, "Piece barcode");
  await page.getByRole("button", { name: "Send 1 piece to Shop 1", exact: true }).click();
  await page.getByRole("dialog", { name: "Confirm stock dispatch" }).getByRole("button", { name: "Confirm dispatch to Shop 1", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Verify arrivals" })).toBeVisible();
  await scan(page, code, "Receipt barcode");
  await page.getByRole("button", { name: "Confirm receipt (1)", exact: true }).click();
  await expect(page.getByText("All pieces received successfully. Stock was added to Shop 1.")).toBeVisible();

  // 6. Bill it at Shop 1 for cash
  await page.goto("/admin/billing");
  await expect(page.getByLabel("Store")).toHaveValue(/.+/);
  await page.getByLabel("Store").selectOption({ label: "SH1 · Shop 1" });
  await scan(page, code, "Add");
  await expect(page.getByRole("cell", { name: "₹10,500.00" }).last()).toBeVisible();
  await page.getByRole("button", { name: "cash", exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/billing\/invoices\/[a-f0-9]{24}/);
  await expect(page.getByText("TAX INVOICE")).toBeVisible();
  await expect(page.getByText("No. SH1-00001")).toBeVisible();
  await expect(page.getByText("Rupees Ten Thousand Five Hundred Only")).toBeVisible();
  await expect(page.getByRole("button", { name: "Print invoice" })).toBeVisible();

  // 7. The piece is now sold and can't be billed again
  await page.goto("/admin/inventory");
  await scan(page, code);
  await expect(page.getByText("sold", { exact: true })).toBeVisible();

  await page.goto("/admin/inventory/receive");
  await page.getByLabel("Product type").selectOption("existing");
  await page.getByText("Fill SKU from an existing piece tag", { exact: true }).click();
  await scan(page, code, "Existing piece barcode");
  await expect(page.getByLabel("Existing product SKU")).toHaveValue(code.replace(/-\d+$/, ""));
  await page.getByRole("button", { name: "Receive & generate codes" }).click();
  await expect(page.getByRole("list", { name: "Generated barcodes" })).toContainText(code.replace(/-001$/, "-003"));
});

test("receiving waits for the photo and keeps a cleared receipt closed", async ({ page }) => {
  await signIn(page, "godownReceiving");
  await page.goto("/admin/inventory/receive");
  await page.getByLabel("Product name").fill("Photographed receiving fixture");
  await page.getByLabel("Category").fill("Silk saree");
  await page.getByLabel("HSN code").fill("5007");
  await page.getByLabel("MRP per piece").fill("2500");
  const submit = page.getByRole("button", { name: "Receive & generate codes" });

  let releasePhoto = () => {};
  const uploadGate = new Promise<void>((resolve) => { releasePhoto = resolve; });
  await page.route("**/api/uploads", async (route) => {
    await uploadGate;
    await route.continue();
  });
  await page.locator('input[type="file"]').setInputFiles("seed-assets/demo-sarees/raga-silk-warm-blue.jpg");
  try {
    await expect(submit).toBeDisabled();
  } finally {
    releasePhoto();
  }
  const uploaded = page.getByRole("img", { name: "Product", exact: true });
  await expect(uploaded).toBeVisible();
  const photoId = (await uploaded.getAttribute("src"))?.split("/").at(-1);
  expect(photoId).toMatch(/^[0-9a-f]{24}$/);
  await expect(submit).toBeEnabled();

  let releaseReceipt = () => {};
  const receiptGate = new Promise<void>((resolve) => { releaseReceipt = resolve; });
  await page.route("**/api/inventory/receipts/*", async (route) => {
    await receiptGate;
    await route.continue();
  });
  const readReceipt = page.waitForRequest("**/api/inventory/receipts/*");
  await submit.click();
  const request = await readReceipt;
  const receivedDetails = page.waitForResponse(request.url());
  try {
    const saved = await page.request.get(request.url());
    expect(saved.ok()).toBe(true);
    expect((await saved.json()).data.product.photoId).toBe(photoId);
    await page.getByRole("button", { name: "Receive another product" }).click();
  } finally {
    releaseReceipt();
  }
  await (await receivedDetails).finished();
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await expect(page.getByTestId("receipt-panel")).toHaveCount(0);
  await expect(page).toHaveURL(/\/admin\/inventory\/receive$/);
});

test("POS queues keyboard scans, keeps failures visible, and only sells at payment", async ({ page }) => {
  await signIn(page);
  const { location, receive, item } = await fixtureStock(page);
  const { codes: [first, retry, last] } = await receive("Scanner POS saree", location("SH1"), 3);
  const { codes: [elsewhere] } = await receive("Scanner wrong location", location("GD1"), 1);
  await page.goto("/admin/billing");
  await page.getByLabel("Store").selectOption({ label: "SH1 · Shop 1" });
  const barcode = page.getByRole("textbox", { name: "Add", exact: true });
  const cash = page.getByRole("button", { name: "cash", exact: true });

  let release = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const scanned: string[] = [];
  let previewRequests = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/invoices/preview") previewRequests++;
  });
  let dropped = false;
  await page.route((url) => url.pathname.startsWith("/api/invoices/items/"), async (route) => {
    const code = decodeURIComponent(new URL(route.request().url()).pathname.split("/").at(-1)!);
    scanned.push(code);
    if (scanned.length === 1) await gate;
    if (code === retry && !dropped) {
      dropped = true;
      await route.abort("failed");
    } else await route.continue();
  });
  try {
    await barcode.focus();
    for (const code of [first, first, retry, elsewhere, last]) {
      await page.keyboard.type(code.toLowerCase());
      await page.keyboard.press("Enter");
    }
    await expect(page.getByText("5 barcodes to check…", { exact: false })).toBeVisible();
    await expect(cash).toBeDisabled();
    await expect(page.getByLabel("Store")).toBeDisabled();
    await page.locator("summary").filter({ hasText: "Customer details" }).click();
    const name = page.getByLabel("Name", { exact: true });
    await name.fill("Scanner Test Customer");
    await name.press("Enter");
    expect(scanned).toEqual([first]);
  } finally {
    release();
  }

  const errors = page.getByRole("list", { name: "Scan errors" });
  await expect(errors).toContainText(`${first} is already on the bill`);
  await expect(errors).toContainText("Network error");
  await expect(errors).toContainText("outside the selected store");
  await expect(page.getByText(`${last} added to the bill.`)).toBeVisible();
  await expect(page.getByLabel("Name", { exact: true })).toBeFocused();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Scanner Test Customer");
  expect(scanned).toEqual([first, retry, elsewhere, last]);
  await expect(page.getByRole("row").filter({ hasText: first })).toHaveCount(1);
  expect((await item(first)).item.status).toBe("available");

  await scan(page, retry, "Add");
  await expect(page.getByText(`${retry} added to the bill.`)).toBeVisible();
  await expect(barcode).toBeFocused();
  await expect(barcode).toHaveValue("");
  await expect(errors).not.toContainText("Network error");
  const billDiscount = page.getByRole("spinbutton", { name: "Discount value" }).last();
  await billDiscount.fill("1");
  await billDiscount.fill("10");
  await expect(page.getByText("₹6,480.00", { exact: true })).toBeVisible();
  expect(previewRequests).toBe(0);
  await expect(cash).toBeEnabled();
  await cash.click();
  await expect(page.getByRole("button", { name: "Print invoice" })).toBeVisible();
  expect((await item(first)).item.status).toBe("sold");

  await page.goto("/admin/billing");
  await scan(page, first, "Add");
  await expect(page.getByRole("list", { name: "Scan errors" })).toContainText("is sold and cannot be billed");
  await expect(barcode).toBeFocused();
  await expect(cash).toBeDisabled();
});

test("Code 39 punctuation survives lookup, dispatch and scoped WEB receiving", async ({ page, browser, baseURL }) => {
  await signIn(page);
  const { read, write, location, receive, item } = await fixtureStock(page);
  type Series = { key: string; prefix: string; next: number; padding: number };
  const sku = (await read<Series[]>("/api/number-series")).find((entry) => entry.key === "sku")!;
  await write("/api/number-series/sku", { ...sku, prefix: "WEB%/" }, "PATCH");
  const source = location("GD2");
  const destination = location("WEB");
  let code: string;
  try {
    [code] = (await receive("Code 39 scanner label", source, 1)).codes;
  } finally {
    const next = (await read<Series[]>("/api/number-series")).find((entry) => entry.key === "sku")!.next;
    await write("/api/number-series/sku", { ...sku, next }, "PATCH");
  }
  expect(code).toContain("WEB%/");
  await page.goto("/admin/inventory");
  await scan(page, `*${code}*`);
  const details = page.getByRole("article", { name: "Piece details" });
  await expect(details).toContainText(code);
  await details.getByRole("link", { name: "View piece history" }).click();
  await expect(page.getByRole("heading", { name: code, exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: code, exact: true })).toBeVisible();
  const { id: binId } = await write<{ id: string }>("/api/bins", { locationId: source, code: "SCAN-R1" });
  await write(`/api/items/${encodeURIComponent(code)}/bin`, { binId }, "PATCH");

  const { id, ref } = await write<{ id: string; ref: string }>("/api/transfers", {
    direct: true, reason: "online_allocation", fromLocationId: source, toLocationId: destination,
  });
  await page.goto("/admin/transfers/" + id);
  await page.getByRole("link", { name: "Go to barcode entry" }).click();
  await expect(page.getByRole("textbox", { name: "Piece barcode" })).toBeFocused();
  await page.keyboard.type(code);
  await page.keyboard.press("Enter");
  await expect(page.getByText(`${code} verified for dispatch.`)).toBeVisible();
  expect((await item(code)).item).toMatchObject({ status: "available", location: { code: "GD2" } });
  await page.getByRole("button", { name: "Send 1 piece to E-Commerce", exact: true }).click();
  const confirmation = page.getByRole("dialog", { name: "Confirm stock dispatch" });
  await expect(confirmation.getByRole("definition")).toHaveText(["Godown 2", "E-Commerce"]);
  await expect(confirmation).toContainText("Code 39 scanner label");
  await expect(confirmation.getByText(code, { exact: true })).toBeVisible();
  await confirmation.getByRole("button", { name: "Confirm dispatch to E-Commerce", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Verify arrivals" })).toBeVisible();
  type Role = { id: string; slug: string; permissions: string[]; allLocations: boolean };
  const roles = await read<Role[]>("/api/roles");
  const headRole = roles.find(({ slug }) => slug === E2E_USERS.head.roleSlug)!;
  const head = await browser.newPage({ baseURL });
  const dashboard = "/admin?location=" + destination;
  const detail = "/admin/transfers/" + id;
  const incoming = "/admin/transfers?queue=incoming&location=" + destination;
  try {
    await signIn(head, "head");
    await head.goto(dashboard);
    const tasks = head.getByRole("region", { name: "Incoming stock" });
    const monitor = tasks.getByRole("link").filter({ hasText: ref }).filter({ hasText: "View incoming transfer" });
    await expect(monitor).toContainText("Code 39 scanner label");
    await expect(monitor).toContainText("1 piece awaiting receipt");
    await expect(monitor).toContainText(/in transit/i);
    await expect(monitor).toHaveAttribute("href", detail);
    await monitor.click();
    await expect(head.getByRole("list", { name: "Expected barcodes" })).toContainText(code);
    await expect(head.getByRole("textbox", { name: "Receipt barcode" })).toHaveCount(0);
    await expect(head.getByRole("button", { name: /Confirm receipt/ })).toHaveCount(0);
    await head.goto(incoming);
    await expect(head.getByRole("link", { name: new RegExp(ref + ".*View incoming transfer", "i") })).toHaveAttribute("href", detail);

    const updated = await write<Role>("/api/roles/" + headRole.id, { permissions: [...headRole.permissions, "transfers.receive_web"] }, "PATCH");
    expect(updated).toMatchObject({ allLocations: true, permissions: [...headRole.permissions, "transfers.receive_web"] });
    await head.goto(dashboard);
    const receiveTask = tasks.getByRole("link").filter({ hasText: ref }).filter({ hasText: "Receive transfer" });
    await expect(receiveTask).toHaveAttribute("href", detail);
    await expect(receiveTask).toContainText("1 piece awaiting receipt");
    await receiveTask.click();

    await head.getByRole("textbox", { name: "Receipt barcode" }).focus();
    await head.keyboard.type(code);
    await head.keyboard.press("Enter");
    await expect(head.getByText(`${code} verified for receipt.`)).toBeVisible();
    expect((await item(code)).item).toMatchObject({ status: "in_transit", location: { code: "WEB" } });
    await head.getByRole("button", { name: "Confirm receipt (1)", exact: true }).click();
    await expect(head.getByText("All pieces received successfully. Stock was added to E-Commerce.")).toBeVisible();
    await expect(head.getByRole("progressbar", { name: "Transfer progress" })).toHaveAttribute("aria-valuetext", "All 3 completed");
    expect((await item(code)).item).toMatchObject({ status: "available", location: { code: "WEB" } });
    await head.goto(dashboard);
    await expect(tasks.getByRole("link").filter({ hasText: ref })).toHaveCount(0);
    await head.goto(incoming);
    await expect(head.getByRole("link", { name: new RegExp(ref) })).toHaveCount(0);
  } finally {
    await head.close();
    await write("/api/roles/" + headRole.id, { permissions: headRole.permissions }, "PATCH");
  }
});

test("an open WEB dashboard refreshes incoming stock on dispatch and each receipt", async ({ page, browser, baseURL }) => {
  await signIn(page);
  const { write, location, receive } = await fixtureStock(page);
  const source = location("GD1");
  const destination = location("WEB");
  const { codes } = await receive("WEB dashboard refresh fixture", source, 2);
  const { id, ref } = await write<{ id: string; ref: string }>("/api/transfers", {
    direct: true, reason: "online_allocation", fromLocationId: source, toLocationId: destination,
  });
  const head = await browser.newPage({ baseURL });
  try {
    await signIn(head, "head");
    await head.goto("/admin?location=" + destination);
    await head.bringToFront();
    const tile = head.getByTestId("hd-tile-WEB");
    const baseline = { incoming: Number(await tile.getAttribute("data-incoming")), available: Number(await tile.getAttribute("data-available")) };
    const incoming = { toHaveText: (value: string, options?: { timeout: number }) => expect(tile).toHaveAttribute("data-incoming", value, options) };
    const available = { toHaveText: (value: string) => expect(tile).toHaveAttribute("data-available", value) };
    const task = head.getByRole("region", { name: "Incoming stock" }).getByRole("link").filter({ hasText: ref });
    const refreshOnFocus = () => head.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(task).toHaveCount(0);

    await write("/api/transfers/" + id + "/dispatch", { codes });
    await incoming.toHaveText(String(baseline.incoming + 2), { timeout: 20_000 });
    await available.toHaveText(String(baseline.available));
    await expect(task).toContainText("2 pieces awaiting receipt");

    await write("/api/transfers/" + id + "/receive", { codes: [codes[0]] });
    await refreshOnFocus();
    await incoming.toHaveText(String(baseline.incoming + 1));
    await available.toHaveText(String(baseline.available + 1));
    await expect(task).toContainText("1 piece awaiting receipt");

    await write("/api/transfers/" + id + "/receive", { codes: [codes[1]] });
    await refreshOnFocus();
    await incoming.toHaveText(String(baseline.incoming));
    await available.toHaveText(String(baseline.available + 2));
    await expect(task).toHaveCount(0);
  } finally {
    await head.close();
  }
});

test("a receipt over 300 pieces gives a print link for every barcode", async ({ page }) => {
  await signIn(page);
  await page.goto("/admin/inventory/receive");
  const vendor = page.getByLabel("Vendor", { exact: true });
  const demoVendor = await vendor.locator("option", { hasText: "Demo catalog" }).getAttribute("value");
  await vendor.selectOption(demoVendor!);
  await page.getByLabel("Product name").fill("QA large receipt");
  await page.getByLabel("Category").fill("Silk saree");
  await page.getByLabel("HSN code").fill("5007");
  await page.getByLabel("Pieces received").fill("301");
  await page.getByLabel("MRP per piece (₹)").fill("1000");
  await page.getByRole("button", { name: "Receive & generate codes" }).click();

  const first = page.getByRole("link", { name: "Print labels 1–300" });
  const last = page.getByRole("link", { name: "Print labels 301–301" });
  const codesFrom = (href: string) => new URL(href, "http://localhost").searchParams.get("codes")!.split(",");
  const firstHref = (await first.getAttribute("href"))!;
  const lastHref = (await last.getAttribute("href"))!;
  expect(new Set([...codesFrom(firstHref), ...codesFrom(lastHref)]).size).toBe(301);
  await page.goto(firstHref);
  await expect(page.getByText(/300 label\(s\).*Code 39/)).toBeVisible();
  await page.goto(lastHref);
  await expect(page.getByText(/1 label\(s\).*Code 39/)).toBeVisible();
});
