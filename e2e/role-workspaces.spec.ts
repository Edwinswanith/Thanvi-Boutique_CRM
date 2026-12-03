import { expect, test, type Page } from "@playwright/test";
import path from "node:path";
import { E2E_USERS } from "./users";

type User = keyof typeof E2E_USERS;

async function signIn(page: Page, role: User) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(E2E_USERS[role].email);
  await page.getByLabel("Password").fill(E2E_USERS[role].password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/admin$/);
}

const roles: { user: User; home: string | RegExp; menu: string[]; allowed: string; denied: string }[] = [
  { user: "owner", home: "Business overview", menu: ["Home", "Inventory", "Sales", "Reports", "Settings"], allowed: "/admin/settings/users", denied: "" },
  { user: "superAdmin", home: "Configuration desk", menu: ["Home", "Settings"], allowed: "/admin/settings/stores", denied: "/admin/inventory" },
  { user: "head", home: "Operations overview", menu: ["Home", "Inventory", "Sales", "Reports"], allowed: "/admin/reports", denied: "/admin/settings/users" },
  { user: "manager", home: /^Good (morning|afternoon|evening)$/, menu: ["Home", "Inventory", "Sales", "Reports"], allowed: "/admin/transfers", denied: "/admin/orders" },
  { user: "salesperson", home: /^Good (morning|afternoon|evening)$/, menu: ["Home", "Inventory", "Sales"], allowed: "/admin/billing/invoices", denied: "/admin/reports" },
  { user: "godownReceiving", home: /^Good (morning|afternoon|evening)$/, menu: ["Home", "Inventory"], allowed: "/admin/inventory/receive", denied: "/admin/inventory/vendors" },
  { user: "godownDistribution", home: /^Good (morning|afternoon|evening)$/, menu: ["Home", "Inventory", "Online orders"], allowed: "/admin/transfers?queue=incoming", denied: "/admin/inventory/receive" },
  { user: "editor", home: "Website catalog", menu: ["Home", "Catalog"], allowed: "/admin/catalog", denied: "/admin/inventory/products" },
  { user: "vendor", home: "Vendor dashboard", menu: ["Home", "Deliveries", "Payments", "My profile"], allowed: "/admin/vendor/deliveries", denied: "/admin/inventory/vendors" },
];

for (const role of roles) {
  test(role.user + " sees the right Home, navigation and access", async ({ page }) => {
    await signIn(page, role.user);
    await expect(page.getByRole("heading", { name: role.home, exact: true })).toBeVisible();
    const navigation = page.getByRole("navigation", { name: "CRM navigation" });
    await expect(navigation.getByRole("link")).toHaveText(role.menu);
    await page.goto(role.allowed);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    if (role.denied) {
      await page.goto(role.denied);
      await expect(page.getByText("Not available for your role")).toBeVisible();
    }
  });
}

async function receiveAtGodown(staff: Page, name: string, quantity: number, photo?: string) {
  await signIn(staff, "godownReceiving");
  await staff.getByRole("link", { name: "Receive vendor stock" }).click();
  if (photo) {
    await staff.locator('input[type="file"]').setInputFiles(photo);
    await expect(staff.getByRole("button", { name: "Remove photo" })).toBeVisible();
  }
  await staff.getByLabel("Product name").fill(name);
  await staff.getByLabel("Category").fill("Silk saree");
  await staff.getByLabel("HSN code").fill("5007");
  await staff.getByLabel("Pieces received").fill(String(quantity));
  await staff.getByLabel("MRP per piece").fill("2500");
  await expect(staff.getByLabel("Purchase price")).toHaveCount(0);
  await staff.getByRole("button", { name: "Receive & generate codes" }).click();
  const barcodes = staff.getByRole("list", { name: "Generated barcodes" });
  await expect(barcodes).toBeVisible();
  const expand = staff.getByRole("button", { name: `Show all ${quantity} barcodes` });
  if (await expand.isVisible()) await expand.click();
  const pieces = barcodes.locator("li > .code");
  await expect(pieces).toHaveCount(quantity);
  return (await pieces.allTextContents()).map((code) => code.trim());
}

test("Godown 1 adds or selects a vendor from a modal and keeps the receiving draft", async ({ page }) => {
  await signIn(page, "godownReceiving");
  await page.getByRole("link", { name: "Receive vendor stock" }).click();
  const vendorSelect = page.getByLabel("Vendor", { exact: true });
  await vendorSelect.selectOption({ label: "DEMOV1 · Kanchipuram Silk Weavers (demo)" });
  const previousVendor = await vendorSelect.inputValue();
  const vendorName = "E2E New Loom Supplier";
  const productName = "E2E Vendor Registration Saree";
  await page.getByLabel("Product name").fill(productName);
  await page.getByLabel("Category").fill("Silk saree");
  await page.getByLabel("HSN code").fill("5007");
  await page.getByLabel("Pieces received").fill("2");
  await page.getByLabel("MRP per piece").fill("2500");
  await page.getByLabel("Notes").fill("Keep this receiving draft");
  await page.locator('input[type="file"]').setInputFiles(path.resolve("seed-assets/demo-sarees/raga-silk-warm-blue.jpg"));
  const photo = page.getByRole("img", { name: "Product", exact: true });
  await expect(photo).toBeVisible();
  const photoUrl = await photo.getAttribute("src");

  const addVendor = page.getByRole("button", { name: "Add vendor", exact: true });
  const modal = page.getByRole("dialog", { name: "Add new vendor" });
  const name = modal.getByLabel("Vendor / business name");
  const save = modal.getByRole("button", { name: "Save vendor", exact: true });
  const cancel = modal.getByRole("button", { name: "Cancel" });
  const gstin = modal.getByLabel("GSTIN");
  await addVendor.click();
  await expect(modal).toHaveAccessibleDescription("Register a new supplier for receiving stock.");
  await expect(gstin).toBeHidden();
  await save.click();
  await expect(name).toBeFocused();
  await name.fill("Discarded Vendor Draft");
  await cancel.click();
  await expect(modal).toBeHidden();
  await expect(addVendor).toBeFocused();
  await expect(vendorSelect).toHaveValue(previousVendor);
  await expect(vendorSelect.locator("option", { hasText: "Discarded Vendor Draft" })).toHaveCount(0);

  await addVendor.click();
  await expect(name).toBeEmpty();
  await name.fill(vendorName);
  await modal.getByLabel("Contact person").fill("Devi");
  await modal.getByLabel("Mobile number with country code").fill("+91 12345");
  await save.click();
  await expect(modal.getByRole("alert")).toContainText("valid mobile number");
  await modal.getByLabel("Mobile number with country code").fill("+91 98765 43210");
  await modal.getByLabel("Email address").fill("register@loom.test");
  await modal.getByText("Additional business details", { exact: true }).click();
  await gstin.fill("33ABCDE1234F1Z5");
  await modal.getByLabel("Business address").fill("1 Weaver Street, Chennai");

  let releaseSave!: () => void;
  const pendingSave = new Promise<void>((resolve) => { releaseSave = resolve; });
  let saveRequests = 0;
  await page.route("**/api/vendors/registration", async (route) => {
    saveRequests++;
    await pendingSave;
    await route.continue();
  });
  try {
    await save.click();
    await expect(modal.getByRole("button", { name: "Saving…" })).toBeDisabled();
    await expect(cancel).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(modal).toBeVisible();
  } finally {
    releaseSave();
  }
  await expect(modal).toBeHidden();
  await page.unroute("**/api/vendors/registration");
  expect(saveRequests).toBe(1);
  const selectedVendor = vendorSelect.locator("option:checked");
  await expect(selectedVendor).toHaveText(new RegExp(`^XY\\d+ · ${vendorName}$`));
  const vendorCode = (await selectedVendor.innerText()).split(" · ")[0];
  const newVendorId = await vendorSelect.inputValue();
  await expect(page.getByRole("status").filter({ hasText: vendorName })).toContainText(`Vendor ID ${vendorCode}`);

  await vendorSelect.selectOption(previousVendor);
  await addVendor.click();
  await name.fill(vendorName);
  await save.click();
  await expect(modal.getByRole("heading", { name: "Possible matching vendors" })).toBeFocused();
  await expect(modal.getByText(vendorCode, { exact: true })).toBeVisible();
  await modal.getByRole("button", { name: "Use this vendor" }).click();
  await expect(modal).toBeHidden();
  await expect(vendorSelect).toHaveValue(newVendorId);
  await expect(vendorSelect.locator("option", { hasText: vendorName })).toHaveCount(1);
  await expect(page.getByLabel("Product name")).toHaveValue(productName);
  await expect(page.getByLabel("Pieces received")).toHaveValue("2");
  await expect(page.getByLabel("MRP per piece")).toHaveValue("2500");
  await expect(page.getByLabel("Notes")).toHaveValue("Keep this receiving draft");
  await expect(photo).toHaveAttribute("src", photoUrl!);

  await page.getByRole("button", { name: "Receive & generate codes" }).click();
  const receipt = page.getByTestId("receipt-panel");
  await expect(receipt.getByText(vendorName, { exact: true })).toBeVisible();
  await expect(receipt.getByRole("list", { name: "Generated barcodes" }).getByRole("listitem")).toHaveCount(2);
  await page.reload();
  await expect(receipt.getByText(vendorName, { exact: true })).toBeVisible();
  await expect(receipt.getByText("Godown 1", { exact: true })).toBeVisible();
});

test("Godown 2 cannot register vendors outside its receiving assignment", async ({ page }) => {
  await signIn(page, "godownDistribution");
  const origin = new URL(page.url()).origin;
  for (const url of ["/api/vendors", "/api/vendors/registration"]) {
    const result = await page.request.post(url, { data: { name: "Blocked E2E supplier" }, headers: { origin } });
    expect(result.status()).toBe(403);
  }
});

test("content editor works from Home through the catalog filters and listing details", async ({ page: owner, browser, baseURL }) => {
  const [editor, shopper] = await Promise.all([browser.newPage({ baseURL }), browser.newPage({ baseURL })]);
  try {
    await Promise.all([signIn(owner, "owner"), signIn(editor, "editor")]);
    const origin = new URL(owner.url()).origin;
    async function read<T>(url: string): Promise<T> {
      const response = await owner.request.get(url);
      expect(response.ok()).toBe(true);
      return (await response.json()).data;
    }
    async function write<T>(page: Page, url: string, data: object, method = "POST"): Promise<T> {
      const response = await page.request.fetch(url, { method, data, headers: { origin } });
      const result = await response.json();
      expect(response.ok(), result.error).toBe(true);
      return result.data;
    }
    const [locations, vendors, catalog, soldOut] = await Promise.all([
      read<{ code: string; id: string }[]>("/api/locations"),
      read<{ id: string; name: string }[]>("/api/vendors"),
      read<{ rows: { sku: string; coverPhotoId: string }[] }>("/api/catalog?status=published&availability=in-stock"),
      read<{ rows: { sku: string }[] }>("/api/catalog?status=published&availability=out-of-stock&limit=1"),
    ]);
    const [live] = catalog.rows;
    const [unavailable] = soldOut.rows;
    const source = locations.find(({ code }) => code === "GD1")!.id;
    const destination = locations.find(({ code }) => code === "GD2")!.id;
    const vendorId = (vendors.find(({ name }) => name.startsWith("Demo catalog")) ?? vendors[0]).id;
    const receive = (data: object) => write<{ productId: string; sku: string; codes: string[] }>(owner, "/api/inventory/receive", {
      vendorId, locationId: source, ...data,
    });
    const readyName = "Catalog QA Copper Cotton";
    const draftName = "Catalog QA Draft Cotton";
    const receivingNote = "New collection received from vendor. Verify the bundle against the supplier paperwork.";
    const productFields = { category: "Cotton saree", hsn: "5208", mrp: 2400, color: "Copper", fabric: "Cotton" };
    const ready = await receive({ ...productFields, name: readyName, quantity: 2, photoIds: [live.coverPhotoId], description: receivingNote });
    const draft = await receive({ ...productFields, name: draftName, quantity: 1 });
    const added = await receive({ existingSku: live.sku, quantity: 1 });
    await write(editor, "/api/catalog/" + draft.productId, {
      title: draftName, slug: "catalog-qa-draft-cotton", collection: "cotton", colour: "Copper",
      shortDescription: "", description: "Short note", highlights: [], care: "", photoIds: [], seoTitle: "", seoDescription: "", featured: false,
    }, "PUT");
    const transfer = await write<{ id: string; ref: string }>(owner, "/api/transfers", {
      direct: true, fromLocationId: source, toLocationId: destination, reason: "replenishment",
    });
    const codes = [...ready.codes, ...added.codes];
    await write(owner, "/api/transfers/" + transfer.id + "/dispatch", { codes });
    await editor.reload();
    const summary = editor.getByRole("region", { name: "Catalog summary" });
    const count = (label: string) => summary.getByRole("link", { name: label, exact: true }).locator("..").locator("..").locator("dd > span").first();
    const before = Number(await count("New products to prepare").textContent());
    const tasks = editor.getByRole("region", { name: "Products requiring your attention" });
    const task = (text: string | RegExp) => tasks.getByRole("listitem").filter({ hasText: text });
    await expect(task(readyName)).toHaveCount(0);
    const incoming = editor.getByRole("region", { name: "Incoming to Godown 2" });
    const incomingProducts = incoming.getByRole("list", { name: `Products in ${transfer.ref}` });
    await expect(incoming).toContainText("Godown 1");
    await expect(incoming).toContainText("0 of 3 received");
    await expect(incomingProducts.getByRole("listitem").filter({ hasText: ready.sku })).toContainText("2 pieces on the way");
    const liveIncoming = incomingProducts.getByRole("listitem").filter({ hasText: live.sku });
    await expect(liveIncoming).toContainText("Live on website");
    await expect(liveIncoming.getByRole("link", { name: /^View .* on website$/ })).toBeVisible();

    await write(owner, "/api/transfers/" + transfer.id + "/receive", { codes });
    await editor.reload();
    await expect(incomingProducts).toHaveCount(0);
    await expect(count("New products to prepare")).toHaveText(String(before + 1));
    const readyTask = task(readyName);
    await expect(readyTask).toContainText(ready.sku);
    await expect(readyTask).toContainText("2 pieces available at Godown 2");
    await expect(readyTask.getByRole("link", { name: new RegExp(`Prepare listing: ${readyName}`) })).toBeVisible();
    await expect(task(draftName)).toContainText(/at least one photo.*description.*Complete product details/);
    await expect(task("Out of stock")).toHaveCount(0);
    const receipts = editor.getByRole("complementary", { name: "Recently received at Godown 2" });
    const replenishment = receipts.getByRole("listitem").filter({ hasText: live.sku });
    await expect(replenishment).toContainText(transfer.ref);
    await expect(replenishment).toContainText("+1 piece received");
    await expect(replenishment).toContainText(/Restocked|Back in stock/);
    await expect(replenishment).toContainText(/updated automatically|restored automatically/i);
    await expect(replenishment.getByRole("link", { name: /^View on website:/ })).toHaveAttribute("href", /^\/shop\/sarees\//);
    const onboarding = receipts.getByRole("listitem").filter({ hasText: ready.sku });
    await expect(onboarding).toContainText("New product");
    await expect(onboarding).toContainText("Prepare the website listing before publishing.");
    await expect(onboarding.getByRole("link", { name: `Prepare listing: ${readyName}` })).toBeVisible();
    await expect(task(live.sku)).toHaveCount(0);
    expect((await editor.request.get("/api/transfers")).status()).toBe(403);
    expect((await editor.request.get("/api/locations")).status()).toBe(403);

    await expect(editor.getByRole("main").getByRole("link", { name: /^View website/ })).toHaveAttribute("href", "/shop");
    await expect(editor.getByRole("main").getByRole("link", { name: "Open catalog", exact: true }).first()).toHaveAttribute("href", "/admin/catalog");
    await summary.getByRole("link", { name: "New products to prepare", exact: true }).click();
    const cards = editor.getByRole("list", { name: "Catalog products" });
    const card = cards.getByRole("link", { name: new RegExp(readyName) });
    await expect(card).toContainText(/MRP.*2 pieces available at Godown 2.*Prepare listing/);
    await expect(card.locator("img")).toBeVisible();
    await card.click();
    await expect(editor.getByLabel("Colour", { exact: true })).toHaveValue("Copper");
    const master = editor.getByLabel("Product details from inventory");
    await expect(master).toContainText(ready.sku);
    await expect(master).toContainText("Cotton saree");
    await expect(master).toContainText("₹2,400");
    await expect(master).toContainText("2 pieces available at Godown 2");
    for (const label of ["Short description", "Full description", "Search description"]) {
      const field = editor.getByLabel(label, { exact: true });
      await expect(field).toBeEmpty();
      await expect(field).toHaveAttribute("placeholder", /\S/);
    }
    const preview = editor.getByRole("figure", { name: "Search result preview" });
    await expect(preview).toContainText("Add a description so Google has something to show.");
    const publish = editor.getByRole("button", { name: "Save & publish", exact: true });
    await expect(publish).toBeDisabled();
    const productPage = `/shop/sarees/${await editor.getByLabel("Web address").inputValue()}`;
    expect((await shopper.goto(productPage))?.status()).toBe(404);

    const websiteCopy = "A copper cotton saree with a light drape and a woven border for everyday wear.";
    await editor.getByLabel("Full description").fill(websiteCopy);
    await expect(preview).toContainText(websiteCopy);
    await publish.click();
    await expect(editor.getByText("Published. It's now live on the website.")).toBeVisible();
    expect((await shopper.goto(productPage))?.status()).toBe(200);
    await expect(shopper.getByText(websiteCopy, { exact: true })).toBeVisible();
    await expect(shopper.locator('meta[name="description"]')).toHaveAttribute("content", websiteCopy);
    await expect(shopper.locator('meta[property="og:description"]')).toHaveAttribute("content", websiteCopy);
    expect(await shopper.content()).not.toContain(receivingNote);

    await editor.getByRole("navigation", { name: "CRM navigation" }).getByRole("link", { name: "Home" }).click();
    await summary.getByRole("link", { name: "Unpublished drafts", exact: true }).click();
    await expect(cards.getByRole("link", { name: new RegExp(draftName) })).toContainText("Continue editing");
    await editor.getByRole("navigation", { name: "CRM navigation" }).getByRole("link", { name: "Home" }).click();
    await summary.getByRole("link", { name: "Out of stock", exact: true }).click();
    await expect(editor.getByRole("combobox", { name: "Godown 2 stock", exact: true })).toHaveValue("out-of-stock");
    await editor.getByLabel("Search catalog", { exact: true }).fill(unavailable.sku);
    await editor.getByRole("button", { name: "Apply filters" }).click();
    await expect(cards.getByRole("link")).toHaveCount(1);
    const soldOutCard = cards.getByRole("link").filter({ hasText: unavailable.sku });
    await expect(soldOutCard).toContainText(/Live on website.*0 pieces available at Godown 2.*Out of stock.*Edit listing/);
  } finally {
    await Promise.all([editor.close(), shopper.close()]);
  }
});

test("godown counts a piece and the owner approves the difference", async ({ browser, baseURL }) => {
  const staff = await browser.newPage({ baseURL });
  const owner = await browser.newPage({ baseURL });
  try {
    const [seen, missing] = await receiveAtGodown(staff, "Stock count QA saree", 2);
    await staff.getByRole("link", { name: "Stock counts", exact: true }).click();
    await staff.getByLabel("SKU (optional)").fill(seen.replace(/-001$/, ""));
    await staff.getByRole("button", { name: "Start count" }).click();
    const countInput = staff.getByRole("textbox", { name: "Add piece" });
    await countInput.fill(seen);
    await countInput.press("Enter");
    await expect(staff.getByText(`${seen} counted.`)).toBeVisible();
    await countInput.fill(seen);
    await countInput.press("Enter");
    await expect(staff.getByRole("list", { name: "Scan errors" })).toContainText("already in this count");
    await countInput.fill("UNKNOWN-001");
    await countInput.dispatchEvent("keydown", { key: "\r", bubbles: true, cancelable: true });
    const counted = staff.getByRole("list", { name: "Counted pieces" });
    await expect(counted.getByRole("listitem")).toHaveCount(2);
    await expect(counted.getByRole("listitem").filter({ hasText: "UNKNOWN-001" })).toContainText("Unexpected");
    await staff.getByRole("button", { name: "Save progress" }).click();
    await expect(staff.getByText("Count progress saved.")).toBeVisible();
    await staff.reload();
    await expect(counted).toContainText(seen);
    await expect(counted.getByRole("listitem").filter({ hasText: "UNKNOWN-001" })).toContainText("Needs review");
    await staff.getByLabel("Reason for any differences").fill("Missing during the shelf count");
    await staff.getByRole("button", { name: "Submit count" }).click();
    await expect(staff.getByRole("region", { name: "Count differences" })).toContainText(missing);
    await expect(staff.getByRole("region", { name: "Count differences" })).toContainText("UNKNOWN-001");
    await expect(staff.getByRole("button", { name: "Approve adjustment" })).toHaveCount(0);

    await signIn(owner, "owner");
    const pending = owner.getByRole("region", { name: "Stock count differences" }).getByRole("link").filter({ hasText: "Godown 1" });
    await pending.click();
    await owner.getByRole("button", { name: "Approve adjustment" }).click();
    await expect(owner.getByText("Approved by")).toBeVisible();
    const item = await owner.request.get("/api/items/" + missing);
    expect(item.ok()).toBe(true);
    expect((await item.json()).data.item.status).toBe("missing");
  } finally {
    await staff.close();
    await owner.close();
  }
});

async function scanPiece(page: Page, code: string) {
  const scan = page.getByRole("textbox", { name: /^(Add|Piece barcode|Receipt barcode)$/ });
  await scan.fill(code);
  await scan.press("Enter");
}

test("a one-product direct plan keeps its quantities after refresh and sign-in", async ({ browser, baseURL }) => {
  const godown = await browser.newPage({ baseURL });
  const manager = await browser.newPage({ baseURL });
  try {
    const product = "Direct plan linen checks";
    const codes = await receiveAtGodown(godown, product, 3, path.resolve("seed-assets/demo-sarees/raga-silk-warm-blue.jpg"));
    const [unrelated] = await receiveAtGodown(godown, "Direct plan unrelated saree", 1);
    const sku = codes[0].replace(/-001$/, "");
    await godown.goto("/admin/transfers?mode=direct");
    await godown.getByRole("searchbox", { name: "Search available products" }).fill(sku);
    await godown.getByRole("button", { name: `Add ${product} (${sku})`, exact: true }).click();
    await godown.getByRole("spinbutton", { name: `Quantity for ${sku}` }).fill("2");
    await godown.locator("#t-to").selectOption({ label: "SH1 · Shop 1" });
    await godown.getByLabel("Transfer reason").selectOption("replenishment");
    const created = godown.waitForResponse((response) => response.url().endsWith("/api/transfers") && response.request().method() === "POST");
    await godown.getByRole("button", { name: "Continue to barcode verification" }).click();
    const response = await created;
    expect(response.status()).toBe(201);
    const transfer = (await response.json()).data;
    expect(transfer).toMatchObject({ direct: true, status: "approved", planned: true, planVersion: 1, lines: [{ sku, qty: 2 }] });
    await expect(godown).toHaveURL(/\/admin\/transfers\/[a-f0-9]{24}$/);
    const transferUrl = godown.url();
    const rowName = new RegExp(transfer.ref);

    await godown.goto("/admin");
    const task = godown.getByRole("region", { name: "Send stock out" }).getByRole("link").filter({ hasText: rowName });
    await expect(task.getByText("Ready to send", { exact: true })).toBeVisible();
    await godown.goto("/admin/transfers");
    const openRow = godown.getByRole("region", { name: "Open transfers" }).getByRole("link", { name: rowName });
    await expect(openRow.getByText("Ready to dispatch", { exact: true })).toBeVisible();
    await openRow.click();
    await expect(godown).toHaveURL(transferUrl);
    await expect(godown.getByText("Ready to dispatch", { exact: true })).toBeVisible();
    await expect(godown.getByRole("button", { name: "Approve request", exact: true })).toHaveCount(0);
    const timeline = godown.getByRole("complementary", { name: "Transfer timeline" });
    await expect(timeline.getByRole("listitem")).toHaveCount(3);
    const createdStep = timeline.getByRole("listitem").filter({ has: godown.getByText("Created", { exact: true }) });
    await expect(createdStep).toHaveAttribute("data-state", "complete");
    await expect(createdStep).toContainText(E2E_USERS.godownReceiving.name);
    await expect(createdStep.locator("time")).toHaveAttribute("datetime", /T/);
    await expect(timeline.getByRole("listitem").filter({ hasText: "Dispatched" })).toHaveAttribute("aria-current", "step");
    await expect(timeline.getByRole("progressbar")).toHaveAttribute("aria-valuetext", "1 of 3 completed");

    const plan = godown.getByRole("region", { name: "Planned products", exact: true });
    const quantities = plan.locator("dd");
    await godown.reload();
    await expect(quantities).toHaveText(["2", "3", "0", "2"]);
    await godown.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(godown).toHaveURL(/\/login$/);
    await signIn(godown, "godownReceiving");
    await godown.goto(transferUrl);
    await expect(quantities).toHaveText(["2", "3", "0", "2"]);
    await expect(plan).toContainText(product);
    await expect.poll(() => plan.getByRole("img", { name: product }).evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);

    const picking = godown.getByRole("list", { name: "Available pieces" });
    await expect(picking.getByRole("listitem")).toHaveCount(3);
    for (const code of codes) await expect(picking).toContainText(code);
    await expect(picking).not.toContainText(unrelated);
    const progress = godown.getByRole("region", { name: "Dispatch summary" });
    await expect(progress).toContainText("0 of 2 verified");
    await scanPiece(godown, unrelated);
    const verification = godown.getByRole("region", { name: "Verify barcodes" });
    await expect(verification).toContainText("not on the transfer plan");
    const barcode = verification.getByRole("textbox", { name: "Piece barcode" });
    await expect(barcode).toBeFocused();
    await barcode.fill(codes[0]);
    await expect(quantities).toHaveText(["2", "3", "0", "2"]);
    await verification.getByRole("button", { name: "Verify barcode" }).click();
    await expect(verification.getByRole("status").filter({ hasText: "verified for dispatch" })).toContainText(codes[0]);
    await expect(barcode).toHaveValue("");
    await expect(barcode).toBeFocused();
    await expect(quantities).toHaveText(["2", "3", "1", "1"]);
    await expect(progress).toContainText("1 of 2 verified");
    await expect(godown.getByRole("button", { name: "Send 1 piece to Shop 1", exact: true })).toBeDisabled();
    await scanPiece(godown, codes[1]);
    await expect(progress).toContainText("2 of 2 verified");
    await scanPiece(godown, codes[2]);
    await expect(verification).toContainText("plan allows only 2");
    await godown.getByRole("button", { name: "Send 2 pieces to Shop 1", exact: true }).click();
    await godown.getByRole("dialog", { name: "Confirm stock dispatch" }).getByRole("button", { name: "Confirm dispatch to Shop 1", exact: true }).click();
    await expect(godown.getByText("in transit", { exact: true })).toBeVisible();
    await expect(timeline.getByRole("listitem").filter({ hasText: "Received" })).toHaveAttribute("aria-current", "step");
    await expect(timeline.getByRole("progressbar")).toHaveAttribute("aria-valuetext", "2 of 3 completed");

    await signIn(manager, "manager");
    await manager.goto(transferUrl);
    for (const code of codes.slice(0, 2)) await scanPiece(manager, code);
    await manager.getByRole("button", { name: "Confirm receipt (2)", exact: true }).click();
    await expect(manager.getByText("All pieces received successfully. Stock was added to Shop 1.")).toBeVisible();
    const receivedTimeline = manager.getByRole("complementary", { name: "Transfer timeline" });
    await expect(receivedTimeline.locator('li[data-state="complete"]')).toHaveCount(3);
    await expect(receivedTimeline.getByRole("progressbar")).toHaveAttribute("aria-valuetext", "All 3 completed");
    await manager.goto("/admin/transfers?queue=history");
    const historyRow = manager.getByRole("region", { name: "History transfers" }).getByRole("link", { name: rowName });
    await expect(historyRow.getByText("received", { exact: true })).toBeVisible();
  } finally {
    await Promise.all([godown.close(), manager.close()]);
  }
});

test("a godown plans two products, verifies exact barcodes, and sends them to Shop 1", async ({ browser, baseURL }) => {
  const godown = await browser.newPage({ baseURL });
  const manager = await browser.newPage({ baseURL });
  try {
    const silk = "Planned Crimson Silk";
    const tissue = "Planned Gold Tissue";
    const first = await receiveAtGodown(godown, silk, 3, path.resolve("seed-assets/demo-sarees/raga-silk-warm-blue.jpg"));
    const second = await receiveAtGodown(godown, tissue, 2);
    const [unrelated] = await receiveAtGodown(godown, "Unplanned Sample Saree", 1);
    const silkSku = first[0].replace(/-001$/, "");
    const tissueSku = second[0].replace(/-001$/, "");
    const available = godown.getByRole("list", { name: "Available products" });
    const selected = godown.getByRole("list", { name: "Selected products" });
    const search = godown.getByRole("searchbox", { name: "Search available products" });
    const continueToVerification = godown.getByRole("button", { name: "Continue to barcode verification" });

    await godown.goto("/admin/transfers?mode=direct");
    await godown.locator("#t-to").selectOption({ label: "SH1 · Shop 1" });
    await godown.getByLabel("Transfer reason").selectOption("replenishment");
    await expect(continueToVerification).toBeDisabled();
    await expect(godown.getByRole("button", { name: "Scan pieces directly" })).toBeEnabled();
    await search.fill(first[0]);
    await expect(available.getByRole("listitem")).toHaveCount(1);
    await expect(available).toContainText(`${silkSku} · Silk saree · 3 available`);
    await expect.poll(() => available.locator("img").evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
    await godown.getByRole("button", { name: `Add ${silk} (${silkSku})`, exact: true }).click();
    await godown.getByRole("button", { name: `Add another ${silk} (${silkSku})`, exact: true }).click();
    const silkQuantity = godown.getByRole("spinbutton", { name: `Quantity for ${silkSku}` });
    await expect(silkQuantity).toHaveValue("2");
    await expect(selected.getByRole("listitem")).toHaveCount(1);
    await silkQuantity.fill("4");
    await expect(continueToVerification).toBeDisabled();
    await expect(godown.getByText("Enter a whole quantity from 1 to 3.")).toBeVisible();
    await silkQuantity.fill("1");

    await search.fill(tissue);
    const addTissue = godown.getByRole("button", { name: `Add ${tissue} (${tissueSku})`, exact: true });
    await addTissue.click();
    await godown.getByRole("button", { name: `Remove ${tissueSku}`, exact: true }).click();
    await expect(selected.getByRole("listitem")).toHaveCount(1);
    await addTissue.click();
    await expect(godown.getByTestId("transfer-summary")).toContainText("2 designs · 2 pieces planned");
    await expect(godown.getByRole("button", { name: "Scan pieces directly" })).toHaveCount(0);
    await godown.setViewportSize({ width: 390, height: 844 });
    expect(await godown.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await continueToVerification.click();
    await expect(godown).toHaveURL(/\/admin\/transfers\/[a-f0-9]{24}$/);

    await godown.setViewportSize({ width: 1440, height: 900 });
    await godown.reload();
    const plans = godown.getByRole("region", { name: "Planned products" });
    await expect(plans.getByRole("listitem")).toHaveCount(2);
    const summary = godown.getByRole("region", { name: "Dispatch summary", exact: true });
    await expect(summary.getByRole("definition")).toHaveText(["Godown 1", "Shop 1", "0", "0 of 2"]);
    await expect(plans).toContainText(silk);
    await expect(plans).toContainText(tissue);
    await expect(godown.getByRole("button", { name: "Approve request" })).toHaveCount(0);
    await expect(godown.getByRole("region", { name: "Transfer type" })).toContainText("Planned direct transfer");
    await expect(godown.getByTestId("pick-instruction")).toHaveText("Pick and verify the products selected in your transfer plan.");
    const picking = godown.getByRole("list", { name: "Available pieces" });
    await expect(picking.getByRole("listitem")).toHaveCount(5);
    await expect(picking).not.toContainText(unrelated);
    const filter = godown.getByRole("combobox", { name: "Planned product", exact: true });
    await filter.selectOption({ label: tissueSku });
    await expect(picking.getByRole("listitem")).toHaveCount(2);
    await expect(picking).toContainText(second[0]);
    await filter.selectOption("");

    const barcodeEntry = godown.getByRole("region", { name: "Verify barcodes" });
    await scanPiece(godown, "UNKNOWN-001");
    await expect(barcodeEntry).toContainText("No physical piece found");
    await scanPiece(godown, unrelated);
    await expect(barcodeEntry).toContainText("not on the transfer plan");
    await scanPiece(godown, first[0]);
    await expect(godown.getByRole("button", { name: "Send 1 piece to Shop 1", exact: true })).toBeDisabled();
    await scanPiece(godown, first[1]);
    await expect(barcodeEntry).toContainText("plan allows only 1");

    await godown.getByRole("button", { name: "Edit plan", exact: true }).click();
    const edit = godown.getByRole("dialog", { name: "Edit transfer plan" });
    await edit.getByRole("spinbutton", { name: `Quantity for ${silkSku}` }).fill("2");
    await edit.getByRole("button", { name: "Save plan", exact: true }).click();
    await expect(edit).toBeHidden();
    await expect(godown.getByRole("button", { name: "Send 0 pieces to Shop 1", exact: true })).toBeDisabled();

    const codes = [first[0], first[1], second[0]];
    const transferPath = new URL(godown.url()).pathname.replace("/admin/", "/api/");
    let releaseFirst = () => {};
    const firstResponse = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const processed: string[] = [];
    await godown.route("**" + transferPath + "/scan", async (route) => {
      processed.push(route.request().postDataJSON().code);
      if (processed.length === 1) await firstResponse;
      await route.continue();
    });
    try {
      await godown.getByRole("button", { name: `Enter barcode ${first[2]}` }).click();
      const input = godown.getByRole("textbox", { name: "Piece barcode" });
      await expect(input).toBeFocused();
      for (const code of [codes[0], codes[0], ...codes.slice(1)]) {
        await godown.keyboard.type(code);
        await godown.keyboard.press("Enter");
      }
      await expect(godown.getByText("4 barcodes to check…", { exact: false })).toBeVisible();
      await expect(godown.getByRole("button", { name: "Send 0 pieces to Shop 1", exact: true })).toBeDisabled();
      await expect(input).toBeFocused();
    } finally {
      releaseFirst();
    }
    const send = summary.getByRole("button", { name: "Send 3 pieces to Shop 1", exact: true });
    await expect(send).toBeEnabled();
    expect(processed).toEqual(codes);
    await expect(barcodeEntry.getByRole("alert")).toContainText("already on this transfer");
    await expect(picking.getByRole("listitem").filter({ hasText: first[0] })).toContainText("Verified for dispatch");
    await expect(summary.getByRole("definition")).toHaveText(["Godown 1", "Shop 1", "2", "3 of 3"]);
    await expect(summary.getByRole("status")).toHaveText("Ready to send to Shop 1.");
    const itemState = async (page: Page, code: string) => {
      const response = await page.request.get(`/api/items/${code}`);
      expect(response.ok()).toBe(true);
      const { item } = (await response.json()).data;
      return [item.location.code, item.status];
    };
    const availableAtSource = codes.map(() => ["GD1", "available"]);
    const unchanged = async () => {
      const response = await godown.request.get(transferPath);
      expect((await response.json()).data).toMatchObject({ status: "approved", items: [] });
      expect(await Promise.all(codes.map((code) => itemState(godown, code)))).toEqual(availableAtSource);
    };
    let dispatchRequests = 0;
    let releaseDispatch = () => {};
    const holdDispatch = new Promise<void>((resolve) => { releaseDispatch = resolve; });
    await godown.route("**" + transferPath + "/dispatch", async (route) => {
      dispatchRequests++;
      await holdDispatch;
      await route.continue();
    });
    await send.click();
    const dialog = godown.getByRole("dialog", { name: "Confirm stock dispatch", exact: true });
    const reference = (await godown.getByRole("heading", { level: 1, includeHidden: true }).textContent())!.trim();
    await expect(dialog).toContainText(reference);
    await expect(dialog).toContainText("Planned direct transfer");
    await expect(dialog.getByRole("definition")).toHaveText(["Godown 1", "Shop 1"]);
    await expect(dialog).toContainText(silk);
    await expect(dialog).toContainText(tissue);
    await expect(dialog).toContainText(/Total verified pieces\s*3/);
    await expect(dialog.getByText("2 pieces", { exact: true })).toBeVisible();
    await expect(dialog.getByText("1 piece", { exact: true })).toBeVisible();
    await expect(dialog.getByRole("list", { name: `Barcodes for ${silkSku}` }).getByRole("listitem")).toHaveText(codes.slice(0, 2));
    await expect(dialog.getByRole("list", { name: `Barcodes for ${tissueSku}` }).getByRole("listitem")).toHaveText([codes[2]]);
    await unchanged();
    await dialog.getByRole("button", { name: "Go back", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(send).toBeEnabled();
    await expect(barcodeEntry.getByRole("list", { name: "Validated dispatch barcodes" }).getByRole("listitem")).toHaveCount(3);
    await unchanged();
    expect(dispatchRequests).toBe(0);

    await send.click();
    try {
      await dialog.getByRole("button", { name: "Confirm dispatch to Shop 1", exact: true }).evaluate((button: HTMLButtonElement) => {
        button.click();
        button.click();
      });
      await expect(dialog.getByRole("button", { name: "Dispatching…", exact: true })).toBeDisabled();
      await expect(dialog.getByRole("button", { name: "Go back", exact: true })).toBeDisabled();
      await expect.poll(() => dispatchRequests).toBe(1);
      await godown.keyboard.press("Escape");
      await expect(dialog).toBeVisible();
      await unchanged();
    } finally {
      releaseDispatch();
    }
    await expect(godown.getByText("in transit", { exact: true })).toBeVisible();
    expect(dispatchRequests).toBe(1);

    await signIn(manager, "manager");
    await manager.goto(godown.url());
    expect(await Promise.all(codes.map((code) => itemState(manager, code)))).toEqual(codes.map(() => ["SH1", "in_transit"]));
    for (const code of codes) {
      const response = await manager.request.get(`/api/items/${code}`);
      const { history } = (await response.json()).data;
      expect(history.filter((movement: { type: string; reference: string }) => movement.type === "dispatch" && movement.reference === reference)).toHaveLength(1);
    }
    for (const code of codes) await scanPiece(manager, code);
    await manager.getByRole("button", { name: "Confirm receipt (3)", exact: true }).click();
    await expect(manager.getByText("All pieces received successfully. Stock was added to Shop 1.")).toBeVisible();
    expect(await Promise.all(codes.map((code) => itemState(manager, code)))).toEqual(codes.map(() => ["SH1", "available"]));
    expect(await itemState(godown, first[2])).toEqual(["GD1", "available"]);
    expect(await itemState(godown, second[1])).toEqual(["GD1", "available"]);
  } finally {
    await Promise.all([godown.close(), manager.close()]);
  }
});

test("the shop request and direct transfer both reach Shop 1 through the right roles", async ({ browser, baseURL }) => {
  const [godown, distribution, manager, head, salesperson] = await Promise.all(
    Array.from({ length: 5 }, () => browser.newPage({ baseURL })),
  );
  try {
    const name = "Banarasi silk transfer test";
    const codes = await receiveAtGodown(godown, name, 10, path.resolve("seed-assets/demo-sarees/raga-silk-warm-blue.jpg"));
    const sku = codes[0].replace(/-001$/, "");
    await godown.getByRole("navigation", { name: "Inventory" }).getByRole("link", { name: "Transfers" }).click();
    await godown.getByLabel("Destination — applies to all pieces").selectOption({ label: "GD2 · Godown 2" });
    // A single sending location is filled in, not offered as a choice.
    await expect(godown.locator("select#t-from")).toHaveCount(0);
    await expect(godown.getByLabel("Send from")).toHaveText("GD1 · Godown 1");
    await godown.getByLabel("Transfer reason").selectOption({ label: "New collection distribution" });
    await godown.getByRole("button", { name: "Scan pieces directly" }).click();
    for (const code of codes) await scanPiece(godown, code);
    await godown.getByRole("button", { name: "Send 10 pieces to Godown 2", exact: true }).click();
    const godownConfirmation = godown.getByRole("dialog", { name: "Confirm stock dispatch" });
    await expect(godownConfirmation.getByRole("definition")).toHaveText(["Godown 1", "Godown 2"]);
    await godownConfirmation.getByRole("button", { name: "Confirm dispatch to Godown 2", exact: true }).click();
    await expect(godown.getByText("in transit", { exact: true })).toBeVisible();

    await signIn(distribution, "godownDistribution");
    const inbound = await distribution.request.get(new URL(godown.url()).pathname.replace("/admin/", "/api/"));
    const shelf = await distribution.request.post("/api/bins", {
      headers: { origin: new URL(godown.url()).origin },
      data: { locationId: (await inbound.json()).data.to.id, code: "PICK-R2-S3", zone: "Silk" },
    });
    expect(shelf.status()).toBe(201);
    await distribution.goto(godown.url());
    const distributionExpected = distribution.getByRole("region", { name: "Expected pieces" });
    const distributionRows = distributionExpected.getByRole("list", { name: "Expected barcodes" }).getByRole("listitem");
    await expect(distributionRows).toHaveCount(8);
    await distributionExpected.getByRole("button", { name: "Next", exact: true }).click();
    await expect(distributionRows).toHaveCount(2);
    await distributionExpected.getByLabel("Search expected pieces").fill(codes[0]);
    await expect(distributionRows).toHaveCount(1);
    await expect(distributionRows.first()).toContainText(codes[0]);
    await distribution.getByLabel("Store received pieces in").selectOption({ label: "PICK-R2-S3" });
    for (const code of codes) await scanPiece(distribution, code);
    await distribution.getByRole("button", { name: "Confirm receipt (10)", exact: true }).click();
    await expect(distribution.getByText("All pieces received successfully. Stock was added to Godown 2.")).toBeVisible();

    await signIn(head, "head");
    await head.getByTestId("hd-tile-SH1").click();
    await expect(head).toHaveURL(/location=/);
    await expect(head.getByRole("heading", { name: "Focused on Shop 1" })).toBeVisible();

    await signIn(manager, "manager");
    await manager.getByRole("link", { name: "Request stock", exact: true }).click();
    await manager.getByLabel("Request from (godown)").selectOption({ label: "GD2 · Godown 2" });
    await manager.getByLabel("Search product by SKU or name").fill(sku);
    await manager.getByRole("button", { name: new RegExp(sku + ".*10 pieces available") }).click();
    await manager.getByLabel("Quantity", { exact: true }).fill("3");
    await manager.getByRole("button", { name: "Send request" }).click();
    await expect(manager).toHaveURL(/\/admin\/transfers\/[a-f0-9]{24}$/);
    const ref = (await manager.getByRole("heading", { level: 1 }).textContent())!.trim();
    const transferUrl = manager.url();
    const transferApi = new URL(transferUrl).pathname.replace("/admin/", "/api/");
    const origin = new URL(transferUrl).origin;
    const unauthorizedApproval = await manager.request.post(transferApi + "/approve", { headers: { origin }, data: {} });
    expect(unauthorizedApproval.status()).toBe(403);
    expect((await distribution.request.get(transferApi + "/pieces")).status()).toBe(409);

    // Refresh the mounted task panel as it would on returning to this tab.
    await head.bringToFront();
    await head.evaluate(() => window.dispatchEvent(new Event("focus")));
    const tasks = head.getByRole("region", { name: "Approve shop requests" });
    const approval = tasks.getByRole("link").filter({ hasText: ref });
    await expect(approval).toBeVisible();
    await expect(approval).toContainText("Review request");
    await expect(tasks.getByRole("link", { name: /See all/ })).toBeVisible();
    await approval.click();
    await expect(head).toHaveURL(transferUrl);
    await expect(head.getByText("requested", { exact: true })).toBeVisible();
    const approvalTimeline = head.getByRole("complementary", { name: "Transfer timeline" });
    const approvalStep = approvalTimeline.getByRole("listitem").filter({ has: head.getByText("Approved", { exact: true }) });
    await expect(approvalTimeline.getByRole("listitem")).toHaveCount(4);
    await expect(approvalStep).toHaveAttribute("aria-current", "step");
    await expect(approvalTimeline.getByRole("progressbar")).toHaveAttribute("aria-valuetext", "1 of 4 completed");
    await expect(head.getByText("10 available at Godown 2", { exact: true })).toBeVisible();
    await expect.poll(() => head.getByRole("img", { name, exact: true }).evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
    await expect(head.getByRole("button", { name: "Reject request" })).toBeVisible();
    await head.getByRole("button", { name: "Approve request" }).click();
    await expect(head.getByText("Request approved. Awaiting dispatch from Godown 2.", { exact: true })).toBeVisible();
    await expect(head.getByText("approved", { exact: true })).toBeVisible();
    await expect(approvalStep).toHaveAttribute("data-state", "complete");
    await expect(approvalStep).toContainText(E2E_USERS.head.name);
    await expect(approvalStep.locator("time")).toHaveAttribute("datetime", /T/);
    await expect(approvalTimeline.getByRole("progressbar")).toHaveAttribute("aria-valuetext", "2 of 4 completed");
    await expect(head.getByRole("textbox", { name: "Add", exact: true })).toHaveCount(0);
    await expect(head.getByRole("button", { name: /^Send \d+ pieces? to / })).toHaveCount(0);
    const unauthorizedDispatch = await head.request.post(transferApi + "/dispatch", { headers: { origin }, data: { codes: codes.slice(0, 3) } });
    expect(unauthorizedDispatch.status()).toBe(403);
    expect((await head.request.get(transferApi + "/pieces")).status()).toBe(403);
    expect((await godown.request.get(transferApi + "/pieces")).status()).toBe(403);
    await head.goto("/admin");
    await expect(head.getByRole("region", { name: "Approve shop requests" }).getByRole("link").filter({ hasText: ref })).toHaveCount(0);

    await distribution.goto(transferUrl);
    const send = distribution.getByRole("button", { name: /^Send \d+ pieces? to Shop 1$/ });
    const validation = distribution.getByRole("region", { name: "Verify barcodes" }).getByRole("alert");
    const picker = distribution.getByRole("region", { name: "Available pieces to pick" });
    await expect(distribution.getByRole("region", { name: "Transfer type" })).toContainText("Request-based transfer");
    await expect(distribution.getByTestId("transfer-origin")).toContainText(`approved by ${E2E_USERS.head.name}`);
    await expect(distribution.getByTestId("pick-instruction")).toHaveText("Pick and verify the products approved by Manager Head.");
    const pickList = picker.getByRole("list", { name: "Available pieces", exact: true });
    const row = (code: string) => pickList.getByRole("listitem").filter({ hasText: code });
    await expect(pickList.getByRole("listitem")).toHaveCount(3);
    await expect(picker).toContainText("Reserved for this request at Godown 2");
    await expect(row(codes[0])).toContainText("PICK-R2-S3");
    await expect(row(codes[0])).toContainText("reserved");
    await expect(row(codes[0])).toContainText("Not selected for dispatch");
    await expect(row(codes[9])).toHaveCount(0);
    await expect(distribution.getByRole("region", { name: "Requested products" }).getByRole("definition")).toHaveText(["3", "3", "3", "0", "3"]);
    await picker.getByLabel("Storage", { exact: true }).selectOption("unshelved");
    await expect(picker.getByText("No available pieces match this view.")).toBeVisible();
    await picker.getByLabel("Storage", { exact: true }).selectOption("shelved");
    await picker.getByLabel("Search pieces").fill("pick-r2-s3");
    await expect(pickList.getByRole("listitem")).toHaveCount(3);
    await expect(row(codes[0])).toBeVisible();

    await distribution.setViewportSize({ width: 390, height: 844 });
    expect(await distribution.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const barcodeInput = distribution.getByRole("textbox", { name: "Piece barcode", exact: true });
    const verified = distribution.getByRole("list", { name: "Validated dispatch barcodes" });
    await row(codes[0]).getByRole("button", { name: `Enter barcode ${codes[0]}`, exact: true }).click();
    await expect(barcodeInput).toHaveValue(codes[0]);
    await expect(row(codes[0])).toContainText("Selected");
    await barcodeInput.press("Enter");
    await barcodeInput.press("Enter");
    await expect(barcodeInput).toBeFocused();
    await expect(verified).toHaveCount(0);
    await expect(send).toBeDisabled();
    await distribution.getByRole("button", { name: "Confirm checked tag" }).click();
    await expect(verified).toContainText("Manually confirmed");
    await expect(distribution.getByText("1 of 3 verified", { exact: true })).toBeVisible();
    await verified.getByRole("button", { name: `Remove ${codes[0]}`, exact: true }).click();
    await expect(distribution.getByText("0 of 3 verified", { exact: true })).toBeVisible();
    await distribution.setViewportSize({ width: 1280, height: 720 });

    for (const invalid of [ref, sku, "MISSING-001"]) {
      await scanPiece(distribution, invalid);
      await expect(validation).toContainText("No physical piece found for " + invalid);
      await expect(send).toBeDisabled();
      await expect(distribution.getByRole("list", { name: "Validated dispatch barcodes" })).toHaveCount(0);
    }
    await scanPiece(distribution, codes[0]);
    await expect(send).toHaveText("Send 1 piece to Shop 1");
    await expect(send).toBeDisabled();
    await scanPiece(distribution, codes[0]);
    await expect(validation).toContainText("already on this transfer");
    for (const code of codes.slice(1, 3)) await scanPiece(distribution, code);
    await expect(send).toBeEnabled();
    await scanPiece(distribution, codes[3]);
    await expect(validation).toContainText("not reserved for this request");
    await expect(send).toHaveText("Send 3 pieces to Shop 1");
    await send.click();
    const requestConfirmation = distribution.getByRole("dialog", { name: "Confirm stock dispatch" });
    await expect(requestConfirmation).toContainText("Request-based transfer");
    await expect(requestConfirmation.getByRole("definition")).toHaveText(["Godown 2", "Shop 1"]);
    await requestConfirmation.getByRole("button", { name: "Confirm dispatch to Shop 1", exact: true }).click();
    await expect(distribution.getByText("in transit", { exact: true })).toBeVisible();
    await expect(distribution.getByRole("heading", { name: "Verify arrivals" })).toHaveCount(0);
    const transit = await manager.request.get("/api/items/" + codes[0]);
    expect((await transit.json()).data.item).toMatchObject({ status: "in_transit", location: { code: "SH1" }, bin: null });
    const deniedReceipt = await distribution.request.post(transferApi + "/receive", { headers: { origin }, data: { codes: [codes[0]] } });
    expect(deniedReceipt.status()).toBe(403);
    const deniedVerification = await head.request.post(transferApi + "/verify-receipt", { headers: { origin }, data: { code: codes[0] } });
    expect(deniedVerification.status()).toBe(403);

    await manager.reload();
    const incoming = manager.getByRole("region", { name: "Incoming products" });
    await expect(incoming.getByText(name, { exact: true })).toBeVisible();
    const expected = manager.getByRole("list", { name: "Expected barcodes" });
    await expect(expected.getByRole("listitem")).toHaveCount(3);
    await expect(expected).not.toContainText(codes[3]);
    const receiptProgress = manager.getByRole("region", { name: "Receiving progress" });
    const receiptValidation = manager.getByRole("region", { name: "Verify arrivals" }).getByRole("alert");
    const receiptInput = manager.getByRole("textbox", { name: "Receipt barcode", exact: true });
    const firstArrival = expected.getByRole("listitem").filter({ hasText: codes[0] });
    const timeline = manager.getByRole("complementary", { name: "Transfer timeline" });
    await manager.setViewportSize({ width: 390, height: 844 });
    expect(await manager.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await firstArrival.getByRole("button", { name: `Enter barcode ${codes[0]}`, exact: true }).click();
    await expect(receiptInput).toHaveValue(codes[0]);
    await receiptInput.press("Enter");
    await expect(receiptProgress).toContainText("0 of 3 pending pieces verified");
    await expect(receiptProgress.getByRole("button", { name: "Confirm receipt (0)" })).toBeDisabled();
    await manager.getByRole("button", { name: "Confirm checked tag" }).click();
    await expect(firstArrival).toContainText("Verified · awaiting confirmation");
    await expect(receiptInput).toBeFocused();
    await expect(receiptInput).toHaveValue("");
    await expect(receiptProgress).toContainText("1 of 3 pending pieces verified");
    await expect(receiptProgress).toContainText("0 of 3 pieces received");
    await expect.poll(async () => (await (await manager.request.get("/api/items/" + codes[0])).json()).data.item.status).toBe("in_transit");
    for (const [code, message] of [[ref, "transfer reference"], [sku, "product SKU"], ["MISSING-001", "No physical piece"],
      [codes[3], "was not dispatched"], [codes[0], "already verified"]]) {
      await scanPiece(manager, code);
      await expect(receiptValidation).toContainText(message);
      await expect(receiptProgress).toContainText("1 of 3 pending pieces verified");
    }
    await manager.getByRole("list", { name: "Verified arrivals" }).getByRole("button", { name: `Remove ${codes[0]}`, exact: true }).click();
    await expect(receiptProgress).toContainText("0 of 3 pending pieces verified");
    await scanPiece(manager, codes[0]);
    await receiptProgress.getByRole("button", { name: "Confirm receipt (1)", exact: true }).click();
    await expect(receiptProgress).toContainText("1 of 3 pieces received"); await expect(receiptProgress).toContainText("2 pieces awaiting receipt");
    const partialStep = timeline.getByRole("listitem").filter({ hasText: "Received" });
    await expect(partialStep).toHaveAttribute("aria-current", "step");
    await expect(partialStep).toContainText("In progress");
    await expect(partialStep).toContainText(E2E_USERS.manager.name);
    await expect(timeline.getByRole("listitem").filter({ hasText: "Dispatched" })).toHaveAttribute("data-state", "complete");
    await scanPiece(manager, codes[0]);
    await expect(receiptValidation).toContainText("already been received");
    for (const code of codes.slice(1, 3)) await scanPiece(manager, code);
    await receiptProgress.getByRole("button", { name: "Confirm receipt (2)", exact: true }).click();
    await expect(manager.getByText("All pieces received successfully. Stock was added to Shop 1.", { exact: true })).toBeVisible();
    const receivedStep = timeline.getByRole("listitem").filter({ hasText: "Received" });
    await expect(receivedStep).toContainText(E2E_USERS.manager.name);
    await expect(receivedStep.locator("time")).toHaveAttribute("datetime", /T/);
    await expect(timeline.locator('li[data-state="complete"]')).toHaveCount(4);
    await expect(timeline.getByRole("progressbar")).toHaveAttribute("aria-valuetext", "All 4 completed");
    await manager.setViewportSize({ width: 1280, height: 720 });
    await manager.goto("/admin/transfers?queue=incoming");
    await expect(manager.getByText(ref, { exact: true })).toHaveCount(0);

    await distribution.goto("/admin/transfers?mode=direct");
    const directReason = distribution.getByLabel("Transfer reason", { exact: true });
    const destination = distribution.getByLabel("Destination — applies to all pieces");
    await expect(directReason).toBeEnabled();
    await expect(destination.locator("option").filter({ hasText: /^WEB · E-Commerce$/ })).toHaveCount(0);
    await expect(directReason.locator('option[value="online_allocation"]')).toHaveCount(0);
    await directReason.selectOption("replenishment");
    await expect(distribution.getByRole("button", { name: "Scan pieces directly" })).toBeDisabled();
    await destination.selectOption({ label: "SH1 · Shop 1" });
    await expect(directReason).toHaveValue("replenishment");
    await distribution.getByRole("button", { name: "Scan pieces directly" }).click();
    await expect(distribution.getByText("Ready to dispatch", { exact: true })).toBeVisible();
    const directTimeline = distribution.getByRole("complementary", { name: "Transfer timeline" });
    await expect(directTimeline.getByRole("listitem")).toHaveCount(3);
    await expect(distribution.getByRole("region", { name: "Planned products", exact: true })).toHaveCount(0);
    await expect(distribution.getByRole("region", { name: "Transfer type" })).toContainText("Direct transfer · Scan to select");
    await expect(distribution.getByTestId("pick-instruction")).toContainText("You do not need to scan every available piece.");
    const directSummary = distribution.getByRole("region", { name: "Dispatch summary", exact: true });
    await expect(directSummary.getByRole("definition")).toHaveText(["Godown 2", "Shop 1", "0", "0"]);
    await expect(directSummary.getByRole("status")).toHaveText("Choose and verify at least one piece to send.");
    await expect(distribution.getByRole("region", { name: "Available pieces to pick" })).toHaveCount(0);
    const chooser = distribution.getByRole("region", { name: "Choose products to send" });
    const counts = chooser.getByRole("definition");
    await expect(counts).toHaveText([/^\d+$/, "0", "0"]);
    const eligible = await counts.first().textContent();
    const chooserRow = (code: string) => chooser.getByRole("list", { name: "Available pieces", exact: true }).getByRole("listitem").filter({ hasText: code });
    await distribution.getByLabel("Search pieces").fill(name);
    await expect(chooserRow(codes[3])).toContainText("PICK-R2-S3");
    await expect(chooserRow(codes[3])).toContainText("Not selected for dispatch");
    await scanPiece(distribution, codes[0]);
    await expect(validation).toContainText("another location");
    for (const code of codes.slice(3, 6)) await scanPiece(distribution, code);
    // The verified pieces stay at their source until the dispatch is confirmed.
    await expect(chooserRow(codes[3])).toContainText("Verified for dispatch");
    await expect(counts).toHaveText([eligible!, "3", "0"]);
    await distribution.getByRole("button", { name: "Send 3 pieces to Shop 1", exact: true }).click();
    const directConfirmation = distribution.getByRole("dialog", { name: "Confirm stock dispatch" });
    await expect(directConfirmation).toContainText("Direct transfer · Scan to select");
    await directConfirmation.getByRole("button", { name: "Confirm dispatch to Shop 1", exact: true }).click();
    await expect(distribution.getByText("in transit", { exact: true })).toBeVisible();
    await manager.goto(distribution.url());
    await expect(incoming.getByText(name, { exact: true })).toBeVisible();
    await scanPiece(manager, codes[3]);
    await receiptProgress.getByRole("button", { name: "Confirm receipt (1)", exact: true }).click();
    await expect(receiptProgress).toContainText("1 of 3 pieces received");
    await scanPiece(manager, codes[4]);
    await receiptProgress.getByRole("button", { name: "Report missing pieces", exact: true }).click();
    const missing = manager.getByRole("dialog", { name: "Report missing pieces" });
    await expect(missing.getByRole("list", { name: `Missing barcodes for ${name}` }).getByRole("listitem")).toHaveText([`${codes[5]}Not received`]);
    await expect(missing.getByRole("definition")).toHaveText(["3", "1", "1", "1"]);
    await expect(missing).toContainText(name);
    const confirmMissing = missing.getByRole("button", { name: "Confirm 1 missing" });
    await expect(confirmMissing).toBeDisabled();
    await missing.getByLabel("Reason for reporting").selectOption({ label: "Other" });
    await expect(confirmMissing).toBeDisabled();
    await missing.getByLabel(/Additional notes/).fill("Bag looked resealed");
    await missing.getByRole("button", { name: "Keep transfer open" }).click();
    await expect(missing).toHaveCount(0);
    await expect(receiptProgress).toContainText("1 of 3 pieces received");
    await expect(manager.getByTestId("transfer-status")).toHaveCount(0);
    await expect(manager.getByText("Partially received", { exact: true })).toBeVisible();
    await receiptProgress.getByRole("button", { name: "Report missing pieces", exact: true }).click();
    await missing.getByLabel("Reason for reporting").selectOption({ label: "Fewer pieces arrived than expected" });
    await missing.getByLabel(/Additional notes/).fill("Only two pieces were in the bag");
    await confirmMissing.click();
    await expect(manager.getByText("Awaiting manager review of the missing pieces.")).toBeVisible();
    await expect(manager.getByTestId("transfer-status")).toContainText("Received with shortages");
    const report = manager.getByTestId("shortage-report");
    await expect(report).toContainText("Fewer pieces arrived than expected");
    await expect(report).toContainText("Only two pieces were in the bag");
    await expect(report).toContainText(E2E_USERS.manager.name);
    const reported = manager.getByRole("region", { name: "Missing piece details" }).getByRole("listitem");
    await expect(reported.getByRole("link", { name: codes[5], exact: true })).toBeVisible();
    await expect(reported).toContainText("In transit");

    const expectedPieces = await Promise.all(codes.map(async (code, i) => {
      const response = await (i < 6 ? manager : distribution).request.get("/api/items/" + code);
      expect(response.ok()).toBe(true);
      const { item } = (await response.json()).data;
      return [item.code, item.location.code, item.status];
    }));
    expect(expectedPieces).toEqual(codes.map((code, i) => [code, i < 6 ? "SH1" : "GD2", i === 5 ? "in_transit" : "available"]));

    await signIn(salesperson, "salesperson");
    await salesperson.getByRole("link", { name: "New bill", exact: true }).click();
    await scanPiece(salesperson, codes[0]);
    await salesperson.getByRole("button", { name: "cash", exact: true }).click();
    await expect(salesperson.getByRole("button", { name: "Print invoice" })).toBeVisible();
    const item = await salesperson.request.get("/api/items/" + codes[0]);
    expect((await item.json()).data.item.status).toBe("sold");
  } finally {
    await Promise.all([godown.close(), distribution.close(), manager.close(), head.close(), salesperson.close()]);
  }
});
