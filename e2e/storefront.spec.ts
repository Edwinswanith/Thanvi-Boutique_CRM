import { expect, test } from "@playwright/test";

test("shopper browses silk, adds a saree to the bag and sees the subtotal", async ({ page }) => {
  await page.goto("/shop");
  await expect(page.getByRole("heading", { name: /Wrap yourself/ })).toBeVisible();

  await page.getByRole("navigation", { name: "Shop by fabric" }).getByRole("link", { name: "Silk" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Silk sarees" })).toBeVisible();
  await page.getByRole("link", { name: "Price: high to low" }).click();
  await expect(page).toHaveURL(/sort=price-desc/);
  await expect(page.getByTestId("product-card").first()).toContainText("Pochampally Pattu Saree");

  await page.getByTestId("product-card").first().getByRole("link", { name: /Pochampally Pattu Saree/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Pochampally Pattu Saree" })).toBeVisible();
  await page.getByRole("button", { name: "ADD TO BAG" }).click();
  const drawer = page.getByRole("dialog", { name: "Added to your bag" });
  await expect(drawer).toBeVisible();
  await expect(page.getByTestId("bag-count")).toHaveText("1");
  await drawer.getByRole("button", { name: "CONTINUE SHOPPING" }).click();
  await expect(drawer).toBeHidden();

  await page.getByRole("button", { name: "BUY NOW" }).click();
  await expect(page).toHaveURL(/\/shop\/bag$/);
  await expect(page.getByTestId("bag-subtotal")).toHaveText("₹3,450");
  await page.reload();
  await expect(page.getByTestId("bag-subtotal")).toHaveText("₹3,450");

  await page.getByRole("button", { name: "One more Pochampally Pattu Saree" }).click();
  await expect(page.getByTestId("bag-subtotal")).toHaveText("₹6,900");
  await page.getByRole("button", { name: "One less Pochampally Pattu Saree" }).click();
  await expect(page.getByTestId("bag-subtotal")).toHaveText("₹3,450");
  await page.getByRole("button", { name: "Remove" }).click();
  await expect(page.getByText("Your bag is empty")).toBeVisible();
});

test("quick add from a product card opens the bag drawer", async ({ page }) => {
  await page.goto("/shop/sarees?fabric=kota");
  await page.getByRole("button", { name: /Add .* to bag/ }).first().click();
  await expect(page.getByRole("dialog", { name: "Added to your bag" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
});

test("the shop is public and unknown sarees 404", async ({ page }) => {
  const res = await page.goto("/shop/sarees/does-not-exist");
  expect(res?.status()).toBe(404);
  await page.goto("/shop/bag");
  await expect(page).toHaveURL(/\/shop\/bag$/);
});

test("a delayed stock refresh keeps a removed product out of the bag", async ({ page, baseURL }) => {
  const slugs = ["pochampally-pattu-cadet-grey", "kota-cotton-forest-green"];
  for (const slug of slugs) {
    const added = await page.request.post("/api/shop/cart", { headers: { origin: baseURL! }, data: { action: "add", slug } });
    expect(added.ok()).toBe(true);
  }
  await page.goto("/shop/sarees");
  await expect(page.getByTestId("bag-count")).toHaveText("2");

  let release!: () => void;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  let captured!: () => void;
  const capturedRefresh = new Promise<void>((resolve) => { captured = resolve; });
  await page.route("**/api/shop/cart", async (route) => {
    if (route.request().postDataJSON().action !== "refresh") return route.continue();
    const response = await route.fetch();
    captured();
    await wait;
    await route.fulfill({ response });
  });
  await page.getByRole("link", { name: "Bag, 2 items" }).click();
  await capturedRefresh;
  const removed = page.getByRole("listitem").filter({ hasText: "Pochampally Pattu Saree" });
  try {
    await removed.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(removed).toHaveCount(0);
  } finally {
    release();
  }
  await expect(removed).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("list", { name: "Bag items" }).getByRole("listitem")).toHaveCount(1);
  await expect(removed).toHaveCount(0);
});
