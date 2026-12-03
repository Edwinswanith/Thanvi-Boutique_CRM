import { describe, expect, it } from "vitest";
import { hasPermission } from "@/lib/rbac/permissions";
import { Product } from "@/models/Product";
import { Item } from "@/models/Item";
import { Location } from "@/models/Location";
import { Transfer } from "@/models/Transfer";
import { Vendor } from "@/models/Vendor";
import { getCatalogWorkspace, getListingEditor, listCatalog, saveListing, setPublished } from "@/server/services/catalog";
import { savePhoto } from "@/server/services/files";
import { createTransfer, dispatchTransfer, receiveTransfer } from "@/server/services/transfers";
import { getPublishedBySlug, isPublishedPhoto, listPublished, liveCollections, publishedBySlugs, relatedPublished } from "@/server/services/storefront";
import { actorWithRole, setupTestDb } from "../setup/db";

setupTestDb();

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]);

async function product(name: string, mrp: number, extra: Record<string, unknown> = {}) {
  const vendor = await Vendor.findOneAndUpdate({ code: "KW1" }, { $setOnInsert: { code: "KW1", name: "Kanchi Weavers" } }, { upsert: true, returnDocument: "after" });
  const p = await Product.create({ sku: `TB${Math.floor(Math.random() * 1e6)}`, name, category: "Saree", hsn: "5007", mrp, vendorId: vendor!._id, ...extra });
  return String(p._id);
}

async function photo(editorId: string): Promise<string> {
  return savePhoto(new File([JPEG], "a.jpg", { type: "image/jpeg" }), editorId);
}

const DESCRIPTION = "A handwoven silk saree with a contrast pallu and a fine zari border, made for festive days.";

function content(overrides: Record<string, unknown> = {}) {
  return {
    slug: "raga-silk-warm-blue", title: "Raga Silk Saree", collection: "silk", colour: "Warm Blue",
    shortDescription: "Featherlight raga silk.", description: DESCRIPTION, highlights: ["Handloom", "Zari border"],
    care: "Dry clean only.", photoIds: [] as string[], seoTitle: "", seoDescription: "", featured: false, ...overrides,
  };
}

describe("roles", () => {
  it("allows catalog editing and protects inventory, transfers, vendor payments and sales", async () => {
    const editor = await actorWithRole("content-editor");
    expect(hasPermission(editor.role, "catalog.approve")).toBe(true);
    expect(hasPermission(editor.role, "inventory.view")).toBe(false);
    expect(hasPermission(editor.role, "inventory.edit")).toBe(false);
    expect(hasPermission(editor.role, "transfers.view")).toBe(false);
    expect(hasPermission(editor.role, "transfers.receive_web")).toBe(false);
    expect(hasPermission(editor.role, "payables.view")).toBe(false);
    expect(editor.role.confidential).toBe(false);
    expect(hasPermission(editor.role, "sales.view")).toBe(false);
    const sa = await actorWithRole("super-admin");
    expect(hasPermission(sa.role, "catalog.view")).toBe(false);
    await expect(getCatalogWorkspace(sa)).rejects.toMatchObject({ status: 403 });
    const owner = await actorWithRole("owner");
    expect(hasPermission(owner.role, "catalog.delete")).toBe(true);
  });
});

describe("catalog editor", () => {
  it("prefills a new listing with product details and leaves website copy blank", async () => {
    const editor = await actorWithRole("content-editor");
    const pic = await photo(editor.id);
    const id = await product("Raga Silk Saree", 135_000, { sku: "TB1000", color: "Warm Blue", fabric: "Raga silk", photoIds: [pic], description: "From the godown." });
    const view = await getListingEditor(editor, id);
    expect(view.exists).toBe(false);
    expect(view.status).toBe("unlisted");
    expect(view.content).toMatchObject({
      title: "Raga Silk Saree", slug: "raga-silk-saree-warm-blue", colour: "Warm Blue", collection: "silk", photoIds: [pic],
      shortDescription: "", description: "", seoTitle: "", seoDescription: "",
    });
    expect(view.product).toMatchObject({ sku: "TB1000", category: "Saree", mrp: 135_000, colour: "Warm Blue", fabric: "Raga silk", availableQuantity: 0 });
    expect(view.product).not.toHaveProperty("description");
  });

  it("saves a draft, rejects duplicate addresses and unknown photos", async () => {
    const editor = await actorWithRole("content-editor");
    const a = await product("Raga Silk Saree", 135_000);
    const b = await product("Other Saree", 99_000);
    const saved = await saveListing(editor, a, content());
    expect(saved.status).toBe("draft");
    await expect(saveListing(editor, b, content())).rejects.toMatchObject({ status: 409 });
    await expect(saveListing(editor, b, content({ slug: "other", photoIds: ["0123456789abcdef01234567"] }))).rejects.toMatchObject({ status: 422 });
    await expect(saveListing(editor, b, content({ slug: "Bad Slug!" }))).rejects.toThrow();
  });

  it("only publishes complete listings, and the shop shows only published ones", async () => {
    const editor = await actorWithRole("content-editor");
    const internalNote = "New collection received from vendor. Verify the delivery against the supplier paperwork.";
    const pic = await photo(editor.id);
    const id = await product("Raga Silk Saree", 135_000, { description: internalNote, photoIds: [pic] });
    const initial = await getListingEditor(editor, id);
    await saveListing(editor, id, initial.content);
    await expect(setPublished(editor, id, true)).rejects.toMatchObject({ status: 422, message: expect.stringContaining("description (40+ characters)") });
    expect(await listPublished()).toHaveLength(0);

    const written = content({ photoIds: [pic], seoDescription: "A handwoven saree with a contrast pallu and zari border." });
    await saveListing(editor, id, written);
    expect(await getListingEditor(editor, id)).toMatchObject({ content: written });
    expect(await isPublishedPhoto(pic)).toBe(false);
    const live = await setPublished(editor, id, true);
    expect(live.status).toBe("published");
    expect(await isPublishedPhoto(pic)).toBe(true);

    const shop = await listPublished();
    expect(shop).toHaveLength(1);
    expect(shop[0]).toMatchObject({ slug: "raga-silk-warm-blue", price: 135_000, photos: [`/api/media/${pic}`] });
    const detail = await getPublishedBySlug("raga-silk-warm-blue");
    expect(detail).toMatchObject({
      shortDescription: written.shortDescription, description: written.description, highlights: written.highlights,
      seo: { title: "Raga Silk Saree | Thanvi Boutique", description: written.seoDescription },
    });
    expect(JSON.stringify(detail)).not.toContain(internalNote);
    expect(await Product.findById(id).select("description").lean()).toMatchObject({ description: internalNote });

    await expect(saveListing(editor, id, content({ photoIds: [] }))).rejects.toMatchObject({ status: 422 });
    await setPublished(editor, id, false);
    expect(await listPublished()).toHaveLength(0);
    expect(await getPublishedBySlug("raga-silk-warm-blue")).toBeNull();
    expect(await isPublishedPhoto(pic)).toBe(false);
  });

  it("price follows the product MRP, not the listing", async () => {
    const editor = await actorWithRole("content-editor");
    const id = await product("Raga Silk Saree", 135_000);
    await saveListing(editor, id, content({ photoIds: [await photo(editor.id)] }));
    await setPublished(editor, id, true);
    await Product.updateOne({ _id: id }, { mrp: 150_000 });
    expect((await getPublishedBySlug("raga-silk-warm-blue"))?.price).toBe(150_000);
  });

  it("lists products with their listing status and counts", async () => {
    const editor = await actorWithRole("content-editor");
    const a = await product("Raga Silk Saree", 135_000);
    await product("Kota Cotton Saree", 115_000);
    await saveListing(editor, a, content({ photoIds: [await photo(editor.id)] }));
    await setPublished(editor, a, true);
    const all = await listCatalog(editor, { q: "", status: "all" });
    expect(all.counts).toEqual({ all: 2, published: 1, draft: 0, unlisted: 1 });
    const firstPage = await listCatalog(editor, { limit: 1 });
    const nextPage = await listCatalog(editor, { limit: 1, page: 2 });
    expect(firstPage).toMatchObject({ counts: all.counts, total: 2, rows: [all.rows[0]] });
    expect(nextPage).toMatchObject({ counts: all.counts, total: 2, rows: [all.rows[1]] });
    expect((await listCatalog(editor, { q: "", status: "unlisted" })).rows.map((r) => r.name)).toEqual(["Kota Cotton Saree"]);
    expect((await listCatalog(editor, { q: "raga", status: "all" })).rows).toHaveLength(1);
  });
});

describe("content editor workspace", () => {
  it("counts designs and shows catalog work from confirmed Godown 2 stock", async () => {
    const [editor, owner, gd2, godown, legacyWeb] = await Promise.all([
      actorWithRole("content-editor"), actorWithRole("owner"),
      Location.findOne({ code: "GD2" }).orFail(), Location.findOne({ code: "GD1" }).orFail(),
      Location.findOne({ code: "WEB" }).orFail(),
    ]);
    const pic = await photo(editor.id);
    const live = await product("Published Copper Saree", 135_000);
    const soldOut = await product("Published Without Available Pieces", 115_000);
    const draft = await product("Draft Cotton Saree", 110_000);
    const ready = await product("New Copper Cotton", 120_000, { color: "Copper", fabric: "Cotton", photoIds: [pic], costPrice: 60_000 });
    const godownOnly = await product("Godown Cotton Saree", 98_000);
    for (const [id, slug] of [[live, "published-copper"], [soldOut, "published-without-stock"]]) {
      await saveListing(editor, id, content({ slug, photoIds: [pic] }));
      await setPublished(editor, id, true);
    }
    await saveListing(editor, draft, content({ slug: "draft-cotton", description: "A short note" }));
    const products = await Product.find({ _id: { $in: [live, soldOut, draft, ready, godownOnly] } }).lean();
    const piece = (id: string, code: string, locationId: string, status = "available") => {
      const p = products.find(({ _id }) => String(_id) === id)!;
      return { productId: id, sku: p.sku, vendorId: p.vendorId, code, locationId, status };
    };
    await Item.insertMany([
      piece(live, "LIVE-001", gd2.id), piece(live, "LIVE-002", godown.id),
      piece(soldOut, "SOLD-001", gd2.id, "reserved"), piece(soldOut, "SOLD-002", legacyWeb.id),
      piece(draft, "DRAFT-001", gd2.id), piece(godownOnly, "GODOWN-001", godown.id),
      piece(ready, "READY-001", godown.id), piece(ready, "READY-002", godown.id),
    ]);
    const transfer = await createTransfer(owner, { fromLocationId: godown.id, toLocationId: gd2.id, direct: true });
    const dispatched = await dispatchTransfer(owner, transfer.id, { codes: ["LIVE-002", "READY-001", "READY-002"] });
    expect(await getCatalogWorkspace(editor)).toMatchObject({
      summary: { live: 2, ready: 0, drafts: 1, outOfStock: 1 },
      // Out-of-stock listings are counted but are not content tasks.
      tasks: [
        { productId: draft, action: "Complete product details", detail: expect.stringMatching(/photo.*description/), availableQuantity: 1 },
      ],
      incoming: {
        total: 1, pieces: 3, rows: [{
          ref: transfer.ref, from: godown.name, to: gd2.name, sent: 3, received: 0, sentAt: dispatched.dispatchedAt,
          products: [
            { quantity: 1, catalog: { productId: live, status: "published", availableQuantity: 1, slug: "published-copper" } },
            { quantity: 2, catalog: { productId: ready, status: "unlisted", availableQuantity: 0, slug: null } },
          ],
        }],
      },
      receipts: [],
      // Both live listings have a single photo, so both miss the optional "3 or more photos" item.
      quality: { live: 2, fewPhotos: 2 },
    });
    expect(await getPublishedBySlug("published-copper")).toMatchObject({ availableQuantity: 1 });

    await receiveTransfer(owner, transfer.id, { codes: ["LIVE-002"] });
    expect(await getCatalogWorkspace(editor)).toMatchObject({
      summary: { live: 2, ready: 0, drafts: 1, outOfStock: 1 },
      incoming: { total: 1, pieces: 2, rows: [{
        ref: transfer.ref, received: 1, products: [{ quantity: 2, catalog: { productId: ready, availableQuantity: 0 } }],
      }] },
      receipts: [{ productId: live, quantity: 1, reference: transfer.ref, published: true, kind: "restocked", availableQuantity: 2, slug: "published-copper" }],
    });
    expect(await getPublishedBySlug("published-copper")).toMatchObject({ availableQuantity: 2 });

    await receiveTransfer(owner, transfer.id, { codes: ["READY-001", "READY-002"] });
    const workspace = await getCatalogWorkspace(editor);
    expect(workspace.summary).toEqual({ live: 2, ready: 1, drafts: 1, outOfStock: 1 });
    expect(workspace.incoming).toMatchObject({ total: 0, pieces: 0, rows: [] });
    expect(workspace.tasks.map((task) => task.productId)).toEqual([ready, draft]);
    expect(workspace.tasks[0]).toMatchObject({
      action: "Prepare listing", availableQuantity: 2, coverPhotoId: pic, detail: expect.stringMatching(/description/),
    });
    expect(workspace.receipts).toMatchObject([
      { productId: ready, quantity: 2, reference: transfer.ref, published: false, receivedAt: expect.any(String), kind: "new", availableQuantity: 2, slug: null, photoId: pic },
      { productId: live, quantity: 1, reference: transfer.ref, published: true, kind: "restocked" },
    ]);
    const readyFilter = await listCatalog(editor, { status: "unlisted", availability: "in-stock" });
    expect(readyFilter).toMatchObject({
      total: 1, rows: [{ productId: ready, name: "New Copper Cotton", availableQuantity: 2, status: "unlisted", mrp: 120_000 }],
    });
    expect((await listCatalog(editor, { status: "published", availability: "out-of-stock" })).rows).toMatchObject([
      { productId: soldOut, status: "published", availableQuantity: 0 },
    ]);
    const view = await getListingEditor(editor, ready);
    expect(view).toMatchObject({ exists: false, product: { colour: "Copper", fabric: "Cotton", availableQuantity: 2, photoIds: [pic] } });
    expect(view.product).not.toHaveProperty("costPrice");
    expect(await listPublished()).toHaveLength(2);
  });

  it("pages Godown 2 transfers newest-first and excludes other destinations", async () => {
    const [editor, godown, gd2, shop, legacyWeb] = await Promise.all([
      actorWithRole("content-editor"),
      Location.findOne({ code: "GD1" }).orFail(),
      Location.findOne({ code: "GD2" }).orFail(),
      Location.findOne({ code: "SH1" }).orFail(),
      Location.findOne({ code: "WEB" }).orFail(),
    ]);
    const id = await product("Incoming Silk", 100_000);
    const incoming = await Product.findById(id).orFail();
    const items = await Item.insertMany([gd2, gd2, gd2, gd2, shop, legacyWeb].map((destination, i) => ({
      code: `SHIP-${i}`, productId: id, sku: incoming.sku, vendorId: incoming.vendorId,
      locationId: destination.id, status: "in_transit",
    })));
    await Transfer.insertMany(items.map((item, i) => ({
      ref: `TR-SHIP-${i}`, fromLocationId: godown.id, toLocationId: item.locationId, direct: true, status: "in_transit",
      dispatchedAt: new Date(Date.UTC(2026, 0, 1, 0, i)),
      items: [{ itemId: item.id, code: item.code, received: false }],
    })));
    const first = (await getCatalogWorkspace(editor)).incoming;
    expect(first).toMatchObject({ total: 4, pieces: 4, page: 1, pages: 2 });
    expect(first.rows.map((row) => row.ref)).toEqual(["TR-SHIP-3", "TR-SHIP-2", "TR-SHIP-1"]);
    const second = (await getCatalogWorkspace(editor, "2")).incoming;
    expect(second).toMatchObject({ total: 4, pieces: 4, page: 2, pages: 2, rows: [{ ref: "TR-SHIP-0" }] });
  });
});

describe("storefront queries", () => {
  it("filters by collection, sorts by price and suggests related pieces", async () => {
    const editor = await actorWithRole("content-editor");
    const pic = await photo(editor.id);
    const items: [string, string, number][] = [["Silk A", "silk", 300_000], ["Silk B", "silk", 100_000], ["Cotton C", "cotton", 200_000]];
    for (const [name, collection, mrp] of items) {
      const id = await product(name, mrp);
      await saveListing(editor, id, content({ slug: name.toLowerCase().replace(" ", "-"), title: name, collection, photoIds: [pic], featured: name === "Cotton C" }));
      await setPublished(editor, id, true);
    }
    expect((await listPublished({ collection: "silk" })).map((p) => p.title).sort()).toEqual(["Silk A", "Silk B"]);
    expect((await listPublished({ sort: "price-asc" })).map((p) => p.price)).toEqual([100_000, 200_000, 300_000]);
    expect((await listPublished())[0].title).toBe("Cotton C");
    expect((await relatedPublished("silk-a", 2))[0].title).toBe("Silk B");
  });
});

describe("storefront helpers", () => {
  it("reports live collections with a cover and refreshes bag lines by slug", async () => {
    const editor = await actorWithRole("content-editor");
    const pic = await photo(editor.id);
    const live = await product("Silk Live", 200_000);
    await saveListing(editor, live, content({ slug: "silk-live", title: "Silk Live", photoIds: [pic] }));
    await setPublished(editor, live, true);
    const draft = await product("Cotton Draft", 100_000);
    await saveListing(editor, draft, content({ slug: "cotton-draft", title: "Cotton Draft", collection: "cotton" }));

    expect(await liveCollections()).toEqual([{ key: "silk", cover: `/api/media/${pic}` }]);
    const fresh = await publishedBySlugs(["silk-live", "cotton-draft", "BAD SLUG", "silk-live"]);
    expect(fresh).toEqual([{ slug: "silk-live", title: "Silk Live", price: 200_000, availableQuantity: 0, image: `/api/media/${pic}`, colour: "Warm Blue", collection: "Silk" }]);
    const [productRow, gd2, godown] = await Promise.all([
      Product.findById(live).orFail(),
      Location.findOne({ code: "GD2" }).orFail(),
      Location.findOne({ code: "GD1" }).orFail(),
    ]);
    const piece = { productId: live, sku: productRow.sku, vendorId: productRow.vendorId };
    await Item.create([
      { ...piece, code: "QA-001", locationId: gd2.id, status: "available" },
      { ...piece, code: "QA-002", locationId: gd2.id, status: "in_transit" },
      { ...piece, code: "QA-003", locationId: godown.id, status: "available" },
    ]);
    expect(await getPublishedBySlug("silk-live")).toMatchObject({ availableQuantity: 1 });
    expect(await publishedBySlugs(["silk-live"])).toEqual([{ ...fresh[0], availableQuantity: 1 }]);
    const owner = await actorWithRole("owner");
    const transfer = await createTransfer(owner, { fromLocationId: godown.id, toLocationId: gd2.id, direct: true });
    await dispatchTransfer(owner, transfer.id, { codes: ["QA-003"] });
    expect(await getPublishedBySlug("silk-live")).toMatchObject({ availableQuantity: 1 });
    await receiveTransfer(owner, transfer.id, { codes: ["QA-003"] });
    expect(await getPublishedBySlug("silk-live")).toMatchObject({ availableQuantity: 2 });
    expect(await publishedBySlugs([])).toEqual([]);
    expect(await getPublishedBySlug("../etc")).toBeNull();
    expect(await isPublishedPhoto("not-an-id")).toBe(false);
  });
});

describe("recent Godown 2 inventory updates", () => {
  it("separates manual onboarding from automatic restocks without creating tasks or listings", async () => {
    const [editor, owner, gd2, godown] = await Promise.all([
      actorWithRole("content-editor"), actorWithRole("owner"),
      Location.findOne({ code: "GD2" }).orFail(), Location.findOne({ code: "GD1" }).orFail(),
    ]);
    const pic = await photo(editor.id);
    const restock = await product("Restock Silk", 100_000);
    const empty = await product("Sold Out Silk", 100_000);
    const draft = await product("Draft Silk", 100_000);
    const fresh = await product("Fresh Silk", 100_000, { photoIds: [pic] });
    const later = await product("Later Silk", 100_000);
    for (const [id, slug] of [[restock, "restock-silk"], [empty, "sold-out-silk"]]) {
      await saveListing(editor, id, content({ slug, photoIds: [pic] }));
      await setPublished(editor, id, true);
    }
    await saveListing(editor, draft, content({ slug: "draft-silk" }));
    const products = await Product.find({ _id: { $in: [restock, empty, draft, fresh, later] } }).lean();
    const piece = (id: string, code: string, locationId: string) => {
      const p = products.find(({ _id }) => String(_id) === id)!;
      return { productId: id, sku: p.sku, vendorId: p.vendorId, code, locationId, status: "available" };
    };
    await Item.insertMany([
      piece(restock, "RS-001", gd2.id), piece(restock, "RS-002", godown.id), piece(empty, "SO-001", godown.id),
      piece(draft, "DR-001", godown.id), piece(fresh, "FR-001", godown.id), piece(later, "LT-001", godown.id),
    ]);
    const transfer = await createTransfer(owner, { fromLocationId: godown.id, toLocationId: gd2.id, direct: true });
    await dispatchTransfer(owner, transfer.id, { codes: ["RS-002", "SO-001", "DR-001", "FR-001", "LT-001"] });
    await receiveTransfer(owner, transfer.id, { codes: ["RS-002", "SO-001", "DR-001", "FR-001", "LT-001"] });
    // Published after its stock arrived: the receipt was onboarding stock, now live.
    await saveListing(editor, later, content({ slug: "later-silk", photoIds: [pic] }));
    await setPublished(editor, later, true);
    const listingsBefore = await (await import("@/models/WebListing")).WebListing.find({}, { productId: 1, status: 1, description: 1, photoIds: 1 }).sort({ _id: 1 }).lean();

    const workspace = await getCatalogWorkspace(editor);
    const kind = (id: string) => workspace.receipts.find((r) => r.productId === id);
    expect(kind(restock)).toMatchObject({ kind: "restocked", quantity: 1, availableQuantity: 2, slug: "restock-silk", photoId: pic });
    expect(kind(empty)).toMatchObject({ kind: "back_in_stock", quantity: 1, availableQuantity: 1, slug: "sold-out-silk" });
    expect(kind(draft)).toMatchObject({ kind: "draft", slug: null });
    expect(kind(fresh)).toMatchObject({ kind: "new", slug: null, photoId: pic });
    expect(kind(later)).toMatchObject({ kind: "listed", slug: "later-silk" });
    // Only content work becomes a task: the new product and the draft, never the restocked listings.
    expect(workspace.tasks.map((t) => [t.productId, t.action])).toEqual(expect.arrayContaining([[fresh, "Prepare listing"], [draft, "Complete product details"]]));
    expect(workspace.tasks.map((t) => t.productId)).not.toEqual(expect.arrayContaining([restock]));
    expect(workspace.tasks.map((t) => t.productId)).not.toContain(empty);
    expect(workspace.summary).toMatchObject({ ready: 1, drafts: 1, outOfStock: 0 });
    // Reading the dashboard changes nothing.
    const after = await (await import("@/models/WebListing")).WebListing.find({}, { productId: 1, status: 1, description: 1, photoIds: 1 }).sort({ _id: 1 }).lean();
    expect(after).toEqual(listingsBefore);
  });
});
