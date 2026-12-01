import { expect, test, type Page } from "@playwright/test";
import { E2E_USERS } from "./users";

async function signIn(page: Page, role: "owner" | "vendor" | "godownReceiving") {
  await page.goto("/admin");
  await page.getByLabel("Email").fill(E2E_USERS[role].email);
  await page.getByLabel("Password").fill(E2E_USERS[role].password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/admin$/, { timeout: 45_000 });
}

test("owner sees vendor dues and records a part payment against a bill", async ({ page }) => {
  await signIn(page, "owner");
  await expect(page.getByTestId("vendor-pending")).toContainText("₹");

  await page.getByRole("link", { name: "Vendor dues" }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: "Vendor dues" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Kanchipuram Silk Weavers (demo)" })).toBeVisible();

  await page.getByRole("link", { name: "Overdue", exact: true }).click();
  await expect(page).toHaveURL(/status=overdue/);
  const row = page.getByRole("row").filter({ hasText: "DEMO-VB-007" });
  await expect(row).toContainText("Overdue");
  await row.getByRole("button", { name: "Pay" }).click();

  const dialog = page.getByRole("dialog", { name: "Bill DEMO-VB-007" });
  await expect(dialog.getByText("No payments yet.")).toBeVisible();
  await dialog.getByLabel("Amount paid (₹)").fill("99999");
  await dialog.getByLabel("Reference (UTR / cheque no.)").fill("E2E-UTR-1");
  await dialog.getByLabel("Amount paid (₹)").fill("4600");
  await dialog.getByRole("button", { name: "Record payment" }).click();
  await expect(dialog.getByText("Payment recorded.")).toBeVisible();
  await expect(dialog.getByText("E2E-UTR-1")).toBeVisible();
  await expect(dialog.getByText("₹20,000.00")).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(row).toContainText("₹20,000.00");
});

test("vendor dues need a sign-in", async ({ page, request }) => {
  expect((await request.get("/api/payables/bills")).status()).toBe(401);
  await page.goto("/admin/payables");
  await expect(page).toHaveURL(/\/login/);
});

test("the linked Vendor can read only their deliveries, invoices and payment history", async ({ page: owner, browser, baseURL }) => {
  const [vendor, godown] = await Promise.all([browser.newPage({ baseURL }), browser.newPage({ baseURL })]);
  try {
    await Promise.all([signIn(owner, "owner"), signIn(vendor, "vendor"), signIn(godown, "godownReceiving")]);
    await expect(vendor.getByText(/Your supplier account needs setup/)).toBeVisible();
    const origin = new URL(owner.url()).origin;
    const vendors = (await (await owner.request.get("/api/vendors")).json()).data as { code: string; id: string; name: string }[];
    const locations = (await (await owner.request.get("/api/locations")).json()).data as { code: string; id: string }[];
    const linked = vendors.find((record) => record.code === "DEMOV1")!;
    const other = vendors.find((record) => record.code === "DEMOV2")!;
    const receiptResponse = await godown.request.post("/api/inventory/receive", {
      headers: { origin }, data: {
        name: "Portal QA Silk Saree", category: "Silk saree", hsn: "5007", mrp: 2100, quantity: 2,
        vendorId: linked.id, locationId: locations.find((location) => location.code === "GD1")!.id,
      },
    });
    expect(receiptResponse.status()).toBe(201);
    const { receiptRef, sku } = (await receiptResponse.json()).data as { receiptRef: string; sku: string };

    await owner.goto("/admin/settings/users");
    await owner.getByRole("row").filter({ hasText: E2E_USERS.vendor.email }).getByRole("button", { name: "Edit" }).click();
    const form = owner.getByRole("dialog", { name: "Edit " + E2E_USERS.vendor.name });
    await form.getByLabel("Supplier account").selectOption(linked.id);
    await form.getByRole("button", { name: "Save", exact: true }).click();
    await expect(form).toHaveCount(0);

    await vendor.reload();
    await expect(vendor.getByRole("heading", { name: "Vendor dashboard" })).toBeVisible();
    await expect(vendor.getByText(linked.name, { exact: true })).toBeVisible();
    const metric = (label: string) => vendor.getByText(label, { exact: true }).locator("..").locator("dd");
    await expect(vendor.getByTestId("vendor-deliveries")).toHaveText("1 delivery");
    await expect(vendor.getByTestId("vendor-pieces")).toHaveText("2 pieces");
    await expect(vendor.getByTestId("vendor-owed")).toHaveText("₹79,400.00");
    await expect(vendor.getByTestId("vendor-drafts")).toContainText("1 bill being prepared by Thanvi");
    await vendor.getByRole("link", { name: "View deliveries" }).click();
    const deliveries = vendor.getByRole("table", { name: "Confirmed deliveries" });
    await expect(deliveries.getByRole("row").filter({ hasText: receiptRef })).toContainText(new RegExp("Godown 1.*" + sku + ".*2.*Received"));
    await expect(deliveries.getByRole("row")).toHaveCount(2);

    const nav = vendor.getByRole("navigation", { name: "CRM navigation" });
    await nav.getByRole("link", { name: "Payments" }).click();
    const invoiceTable = vendor.getByRole("table", { name: "Supplier invoices" });
    await expect(invoiceTable.getByRole("row").filter({ hasText: "INV-2000" })).toContainText("Paid");
    await expect(invoiceTable.getByRole("row").filter({ hasText: "INV-2014" })).toContainText("Part paid");
    await expect(invoiceTable.getByRole("row").filter({ hasText: "INV-2021" })).toContainText("Unpaid");
    await expect(invoiceTable.getByRole("row")).toHaveCount(6);
    await invoiceTable.getByRole("link", { name: "INV-2000", exact: true }).click();
    await expect(vendor.getByRole("heading", { name: "Payment history" })).toBeVisible();
    await expect(vendor.getByRole("table", { name: "Recorded payments" })).toContainText("DEMO-UTR-1");
    await expect(metric("Outstanding payment")).toHaveText("₹0.00");
    await nav.getByRole("link", { name: "My profile" }).click();
    await expect(vendor.getByLabel("Supplier profile")).toContainText(linked.code);
    const foreignInvoice = (await (await owner.request.get("/api/payables/bills?vendorId=" + other.id)).json()).data[0] as { id: string };
    const blocked = await vendor.goto("/admin/vendor/payments/" + foreignInvoice.id);
    expect(blocked?.status()).toBe(404);

    const restricted = await Promise.all([
      vendor.request.get("/api/payables/bills"),
      vendor.request.get("/api/transfers"),
      vendor.request.get("/api/users"),
      vendor.request.get("/api/analytics/overview"),
      vendor.request.get("/api/invoices"),
      vendor.request.post("/api/inventory/receive", { headers: { origin }, data: {} }),
      vendor.request.post("/api/payables/bills/" + foreignInvoice.id + "/payments", { headers: { origin }, data: {} }),
    ]);
    expect(restricted.map((response) => response.status())).toEqual([403, 403, 403, 403, 403, 403, 403]);
  } finally {
    await Promise.all([vendor.close(), godown.close()]);
  }
});
