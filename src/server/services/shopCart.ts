import { AppError } from "@/lib/api";
import { connectDb } from "@/lib/db";
import { MAX_CART_LINES, addLine, quantityLimit, refreshLines, setQty, type CartAction, type CartSnapshot } from "@/lib/storefront/cart";
import { ShopCart } from "@/models/ShopCart";
import { publishedBySlugs } from "./storefront";

export async function changeShopCart(id: string, change: CartAction): Promise<CartSnapshot> {
  await connectDb();
  // Reapply the requested change to the latest bag when another tab writes first.
  for (let attempt = 0; attempt < 5; attempt++) {
    const saved = await ShopCart.findById(id).lean();
    const previous = saved?.lines ?? [];
    const selected = change.action === "remove" ? previous.filter((line) => line.slug !== change.slug) : previous;
    const slugs = selected.map((line) => line.slug);
    if (change.action === "add" && !slugs.includes(change.slug)) {
      if (slugs.length >= MAX_CART_LINES) throw new AppError(`Your bag can hold up to ${MAX_CART_LINES} different products.`, 409);
      slugs.push(change.slug);
    }

    const catalog = slugs.length ? await publishedBySlugs(slugs) : [];
    const snapshot = refreshLines(selected, catalog);

    if (change.action === "add") {
      const item = catalog.find((product) => product.slug === change.slug);
      if (!item || !quantityLimit(item)) throw new AppError("This product is no longer available online.", 409);
      if (!change.onlyIfMissing || !snapshot.lines.some((line) => line.slug === item.slug)) {
        snapshot.lines = addLine(snapshot.lines, item);
      }
    } else if (change.action === "changeQuantity") {
      const current = snapshot.lines.find((line) => line.slug === change.slug);
      if (current) snapshot.lines = setQty(snapshot.lines, change.slug, current.qty + change.delta);
    }

    const lines = snapshot.lines.map(({ slug, title, qty }) => ({ slug, title, qty }));
    if (lines.length === previous.length && lines.every((line, index) => {
      const old = previous[index];
      return old.slug === line.slug && old.qty === line.qty && old.title === line.title;
    })) return snapshot;

    try {
      const result = await ShopCart.updateOne(
        { _id: id, revision: saved?.revision ?? 0 },
        { $set: { lines }, $inc: { revision: 1 } },
        { upsert: !saved },
      );
      if (result.matchedCount || result.upsertedCount) return snapshot;
    } catch (error) {
      // Two first writes can both try to insert the same guest cart.
      if (saved || (error as { code?: number })?.code !== 11000) throw error;
    }
  }
  throw new AppError("Your bag changed in another tab. Please try again.", 409);
}
