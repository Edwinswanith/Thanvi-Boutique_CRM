import { Types, type PipelineStage } from "mongoose";
import { AppError } from "@/lib/api";
import { guessCollection, slugify } from "@/lib/storefront/collections";
import { canPublish, publishChecklist, type ListingContent } from "@/lib/storefront/listing";
import { catalogQuerySchema, listingSchema } from "@/lib/validation/catalog";
import { Item } from "@/models/Item";
import { Product } from "@/models/Product";
import { StockMovement } from "@/models/StockMovement";
import { WebListing } from "@/models/WebListing";
import { can, type Actor } from "@/server/actor";
import { availableOnlineStock, onlineStockLocation } from "./onlineStock";
import { writeAudit } from "./audit";
import { photosExist } from "./files";
import { escapeRegex } from "./stock";
import { awaitingReceiptSummary } from "./transferQueues";

/** Admin side of the website catalog: one WebListing per product. */

export type CatalogStatus = "published" | "draft" | "unlisted";

export interface CatalogRow {
  productId: string;
  sku: string;
  name: string;
  mrp: number;
  coverPhotoId: string | null;
  status: CatalogStatus;
  slug: string | null;
  title: string | null;
  updatedAt: string | null;
  availableQuantity: number;
}

export interface CatalogList {
  rows: CatalogRow[];
  counts: Record<"all" | CatalogStatus, number>;
  total: number;
}

export interface ListingEditorView {
  product: {
    id: string; sku: string; name: string; mrp: number; category: string; fabric: string; colour: string;
    photoIds: string[]; availableQuantity: number;
  };
  content: ListingContent;
  status: CatalogStatus;
  exists: boolean;
  publishedAt: string | null;
  updatedAt: string | null;
}

interface ProductLean {
  _id: Types.ObjectId;
  sku: string;
  name: string;
  mrp: number;
  category: string;
  fabric?: string;
  color?: string;
  photoIds?: string[];
}

type ListingLean = Omit<ListingContent, "collection"> & {
  collectionKey?: string;
  _id: Types.ObjectId;
  productId: Types.ObjectId;
  status: "draft" | "published";
  publishedAt?: Date | null;
  updatedAt?: Date;
};

type CatalogProduct = ProductLean & {
  listing: ListingLean | null;
  status: CatalogStatus;
  availableQuantity: number;
};

const productFields = { sku: 1, name: 1, mrp: 1, category: 1, fabric: 1, color: 1, photoIds: 1, createdAt: 1 };
const productOrder = { createdAt: -1, _id: -1 } as const;
async function onlineLocationId() {
  const location = await onlineStockLocation();
  return location?._id ?? null;
}

const iso = (d: Date | null | undefined) => (d ? new Date(d).toISOString() : null);

const toContent = (l: ListingLean): ListingContent => ({
  slug: l.slug, title: l.title, collection: l.collectionKey ?? "", colour: l.colour ?? "",
  shortDescription: l.shortDescription ?? "", description: l.description ?? "", highlights: l.highlights ?? [],
  care: l.care ?? "", photoIds: l.photoIds ?? [], seoTitle: l.seoTitle ?? "", seoDescription: l.seoDescription ?? "",
  featured: Boolean(l.featured),
});

async function findProduct(productId: string): Promise<ProductLean> {
  if (!Types.ObjectId.isValid(productId)) throw new AppError("Product not found", 404);
  const p = await Product.findById(productId, productFields).lean<ProductLean>();
  if (!p) throw new AppError("Product not found", 404);
  return p;
}

function catalogProducts(q = ""): PipelineStage[] {
  const search: PipelineStage[] = q
    ? [{ $match: { $or: [{ sku: q.toUpperCase() }, { name: { $regex: escapeRegex(q), $options: "i" } }] } }]
    : [];
  return [
    ...search,
    { $project: productFields },
    { $lookup: { from: WebListing.collection.name, localField: "_id", foreignField: "productId", as: "listing" } },
    { $set: { listing: { $ifNull: [{ $first: "$listing" }, null] } } },
    { $set: { status: { $ifNull: ["$listing.status", { $cond: ["$listing", "draft", "unlisted"] }] } } },
  ];
}

function catalogStock(locationId: Types.ObjectId | null): PipelineStage.FacetPipelineStage[] {
  return locationId ? [
    { $lookup: {
      from: Item.collection.name, localField: "_id", foreignField: "productId", as: "webStock",
      pipeline: [{ $match: availableOnlineStock(locationId) }, { $count: "quantity" }],
    } },
    { $set: { availableQuantity: { $ifNull: [{ $first: "$webStock.quantity" }, 0] } } },
    { $unset: "webStock" },
  ] : [{ $set: { availableQuantity: 0 } }];
}

function catalogRow(p: CatalogProduct): CatalogRow {
  return {
    productId: String(p._id), sku: p.sku, name: p.name, mrp: p.mrp,
    coverPhotoId: p.listing?.photoIds?.[0] ?? p.photoIds?.[0] ?? null,
    status: p.status, slug: p.listing?.slug ?? null, title: p.listing?.title ?? null,
    updatedAt: iso(p.listing?.updatedAt), availableQuantity: p.availableQuantity,
  };
}

export async function listCatalog(_actor: Actor, query: unknown): Promise<CatalogList> {
  const { q, status, availability, page, limit } = catalogQuerySchema.parse(query);
  const stock = catalogStock(await onlineLocationId());
  const pageStages: PipelineStage.FacetPipelineStage[] = [{ $sort: productOrder }, { $skip: (page - 1) * limit }, { $limit: limit }];
  if (!q && status === "all" && availability === "all") {
    const [rows, all, statuses] = await Promise.all([
      Product.aggregate<CatalogProduct>([...pageStages, ...catalogProducts(), ...stock]),
      Product.countDocuments().hint("_id_"),
      WebListing.aggregate<{ _id: "published" | "draft"; count: number }>([
        { $lookup: {
          from: Product.collection.name, localField: "productId", foreignField: "_id", as: "product",
          pipeline: [{ $project: { _id: 1 } }],
        } },
        { $match: { "product.0": { $exists: true } } },
        { $group: { _id: { $ifNull: ["$status", "draft"] }, count: { $sum: 1 } } },
      ]),
    ]);
    const published = statuses.find((row) => row._id === "published")?.count ?? 0;
    const draft = statuses.find((row) => row._id === "draft")?.count ?? 0;
    return { rows: rows.map(catalogRow), counts: { all, published, draft, unlisted: Math.max(0, all - published - draft) }, total: all };
  }
  const stockFilter: PipelineStage[] = availability === "all" ? [] : [
    { $match: { availableQuantity: availability === "in-stock" ? { $gt: 0 } : 0 } },
  ];
  const [result] = await Product.aggregate<{ rows: CatalogProduct[]; counts: { _id: CatalogStatus; count: number }[] }>([
    ...catalogProducts(q),
    ...(availability === "all" ? [] : stock),
    ...stockFilter,
    { $facet: {
      rows: [
        { $match: status === "all" ? {} : { status } },
        ...pageStages, ...(availability === "all" ? stock : []),
      ],
      counts: [{ $group: { _id: "$status", count: { $sum: 1 } } }],
    } },
  ]);
  const count = (s: CatalogStatus) => result.counts.find(({ _id }) => _id === s)?.count ?? 0;
  const counts = { all: result.counts.reduce((n, row) => n + row.count, 0), published: count("published"), draft: count("draft"), unlisted: count("unlisted") };
  return { rows: result.rows.map(catalogRow), counts, total: counts[status] };
}

function defaultsFrom(p: ProductLean): ListingContent {
  // Receiving notes live on the product. Customer-facing copy is authored on the listing.
  return {
    slug: slugify([p.name, p.color].filter(Boolean).join(" ")), title: p.name,
    collection: guessCollection(p.fabric ?? "", p.category, p.name), colour: p.color ?? "",
    shortDescription: "", description: "", highlights: [], care: "",
    photoIds: p.photoIds ?? [], seoTitle: "", seoDescription: "", featured: false,
  };
}

export async function getListingEditor(_actor: Actor, productId: string): Promise<ListingEditorView> {
  const [p, locationId] = await Promise.all([findProduct(productId), onlineLocationId()]);
  const [l, availableQuantity] = await Promise.all([
    WebListing.findOne({ productId: p._id }).lean<ListingLean>(),
    locationId ? Item.countDocuments({ productId: p._id, ...availableOnlineStock(locationId) }) : 0,
  ]);
  return {
    product: {
      id: String(p._id), sku: p.sku, name: p.name, mrp: p.mrp, category: p.category,
      fabric: p.fabric ?? "", colour: p.color ?? "", photoIds: p.photoIds ?? [], availableQuantity,
    },
    content: l ? toContent(l) : defaultsFrom(p),
    status: l ? l.status : "unlisted",
    exists: Boolean(l),
    publishedAt: iso(l?.publishedAt),
    updatedAt: iso(l?.updatedAt),
  };
}

function missingRequired(content: ListingContent): string {
  return publishChecklist(content).filter((i) => i.required && !i.ok).map((i) => i.label.toLowerCase()).join(", ");
}

/**
 * How a Godown 2 receipt affected the website, based on the listing and the
 * available stock just before the receipt:
 * - new: no listing yet, so the stock waits for an editor to prepare one;
 * - draft: a listing exists but is not published;
 * - restocked: already live with available stock;
 * - back_in_stock: live with no sellable stock just before this receipt;
 * - listed: the listing was published after this stock arrived (it was the onboarding stock).
 */
export type WebReceiptKind = "new" | "draft" | "restocked" | "back_in_stock" | "listed";

export const RECENT_RECEIPTS = 6;
const INCOMING_PER_PAGE = 3;

/** Incoming Godown 2 pieces can be previewed before they are available to sell. */
async function incomingOnlineStock(locationId: Types.ObjectId | null, page: number) {
  const { total, pieces, rows } = locationId
    ? await awaitingReceiptSummary({ toLocationId: locationId }, INCOMING_PER_PAGE, "newest", (page - 1) * INCOMING_PER_PAGE)
    : { total: 0, pieces: 0, rows: [] };
  const pending = rows.map((transfer) => ({ transfer, codes: transfer.items.filter((item) => !item.received).map((item) => item.code) }));
  const codes = pending.flatMap((row) => row.codes);
  const items = codes.length ? await Item.find({ code: { $in: codes } }).select("code productId sku").lean() : [];
  const itemsByCode = new Map(items.map((item) => [item.code, item]));
  const productIds = [...new Map(items.map((item) => [String(item.productId), item.productId])).values()];
  const products = productIds.length ? await Product.aggregate<CatalogProduct>([
    { $match: { _id: { $in: productIds } } }, ...catalogProducts(), ...catalogStock(locationId),
  ]) : [];
  const byId = new Map(products.map((product) => [String(product._id), catalogRow(product)]));

  return {
    total, pieces, page, pages: Math.max(1, Math.ceil(total / INCOMING_PER_PAGE)),
    rows: pending.map(({ transfer, codes }) => {
      const grouped = new Map<string, { sku: string; quantity: number }>();
      for (const code of codes) {
        const item = itemsByCode.get(code);
        const id = item ? String(item.productId) : "";
        const group = grouped.get(id) ?? { sku: item?.sku ?? "", quantity: 0 };
        group.quantity += 1;
        grouped.set(id, group);
      }
      return {
        ref: transfer.ref, from: transfer.from.name, to: transfer.to.name,
        sentAt: transfer.dispatchedAt ?? transfer.createdAt,
        sent: transfer.items.length, received: transfer.items.length - codes.length,
        products: Array.from(grouped, ([id, group]) => ({ id, ...group, catalog: byId.get(id) ?? null })),
      };
    }),
  };
}

const isAvailableHere = (locationId: Types.ObjectId, location: unknown, status: unknown) => String(location) === String(locationId) && status === "available";

async function recentOnlineStockReceipts(locationId: Types.ObjectId | null) {
  if (!locationId) return [];
  type Receipt = {
    _id: { productId: Types.ObjectId; reference: string };
    startedAt: Date;
    receivedAt: Date;
    quantity: number;
    product: { name: string; sku: string; photoIds?: string[] };
    listing: { status: "published" | "draft"; slug: string; photoIds?: string[]; publishedAt?: Date | null }[];
    available: { n: number }[];
  };
  const receipts = await StockMovement.aggregate<Receipt>([
    { $match: { type: { $in: ["transfer_receive", "receive"] }, toLocationId: locationId, toStatus: "available" } },
    { $lookup: {
      from: Item.collection.name, localField: "itemId", foreignField: "_id", as: "piece",
      pipeline: [{ $project: { productId: 1 } }],
    } },
    { $unwind: "$piece" },
    { $group: {
      _id: { productId: "$piece.productId", reference: "$reference" },
      quantity: { $sum: 1 }, startedAt: { $min: "$createdAt" }, receivedAt: { $max: "$createdAt" },
    } },
    { $sort: { receivedAt: -1, "_id.reference": 1, "_id.productId": 1 } },
    { $lookup: {
      from: Product.collection.name, localField: "_id.productId", foreignField: "_id", as: "product",
      pipeline: [{ $project: { name: 1, sku: 1, photoIds: { $slice: ["$photoIds", 1] } } }],
    } },
    { $unwind: "$product" },
    { $limit: RECENT_RECEIPTS },
    { $lookup: {
      from: WebListing.collection.name, localField: "_id.productId", foreignField: "productId", as: "listing",
      pipeline: [{ $project: { status: 1, slug: 1, publishedAt: 1, photoIds: { $slice: ["$photoIds", 1] } } }],
    } },
    { $lookup: {
      from: Item.collection.name, localField: "_id.productId", foreignField: "productId", as: "available",
      pipeline: [{ $match: availableOnlineStock(locationId) }, { $count: "n" }],
    } },
  ]);
  if (!receipts.length) return [];

  // Recover stock just before each receipt by reversing availability changes since then.
  // Uses only the authoritative current count and later ledger rows, so older history is not needed.
  const since = new Date(Math.min(...receipts.map((r) => r.startedAt.getTime())));
  const pieces = await Item.find({ productId: { $in: receipts.map((r) => r._id.productId) } }, { productId: 1 }).lean();
  const productOf = new Map(pieces.map((piece) => [String(piece._id), String(piece.productId)]));
  const changes = await StockMovement.find({
    itemId: { $in: pieces.map((piece) => piece._id) }, createdAt: { $gte: since },
    $or: [{ toLocationId: locationId }, { fromLocationId: locationId }],
  }, { itemId: 1, createdAt: 1, fromLocationId: 1, toLocationId: 1, fromStatus: 1, toStatus: 1 }).lean();
  const stockBefore = (productId: string, at: Date, now: number) => changes.reduce((n, m) => {
    if (productOf.get(String(m.itemId)) !== productId || m.createdAt < at) return n;
    const was = isAvailableHere(locationId, m.fromLocationId, m.fromStatus);
    const is = isAvailableHere(locationId, m.toLocationId, m.toStatus);
    return n - (is && !was ? 1 : 0) + (was && !is ? 1 : 0);
  }, now);

  return receipts.map((receipt) => {
    const productId = String(receipt._id.productId);
    const listing = receipt.listing[0] ?? null;
    const availableQuantity = receipt.available[0]?.n ?? 0;
    let kind: WebReceiptKind = !listing ? "new" : listing.status === "draft" ? "draft" : "restocked";
    if (kind === "restocked") {
      if (listing!.publishedAt && listing!.publishedAt > receipt.startedAt) kind = "listed";
      else if (stockBefore(productId, receipt.startedAt, availableQuantity) === 0) kind = "back_in_stock";
    }
    return {
      productId, reference: receipt._id.reference || null,
      name: receipt.product.name, sku: receipt.product.sku, quantity: receipt.quantity,
      receivedAt: receipt.receivedAt.toISOString(), published: listing?.status === "published",
      kind, availableQuantity, slug: listing?.status === "published" ? listing.slug : null,
      photoId: listing?.photoIds?.[0] ?? receipt.product.photoIds?.[0] ?? null,
    };
  });
}

function catalogTask(p: CatalogProduct) {
  const row = catalogRow(p);
  const missing = missingRequired(p.listing ? toContent(p.listing) : defaultsFrom(p));
  if (p.status === "unlisted") {
    return { ...row, action: "Prepare listing", detail: missing ? `Add ${missing}.` : "Review the product details and prepare the listing." };
  }
  return {
    ...row, action: missing ? "Complete product details" : "Continue editing",
    detail: missing ? `Add ${missing}.` : "Review the draft, then publish it.",
  };
}

/**
 * Live listings missing the optional publish-checklist items (3+ photos, a short
 * description, search title and description). Read-only; nothing is changed.
 */
async function listingQuality() {
  const blank = (field: string) => ({ $eq: [{ $trim: { input: { $ifNull: [field, ""] } } }, ""] });
  const [row] = await WebListing.aggregate<{ live: number; fewPhotos: number; noShort: number; noSearch: number }>([
    { $match: { status: "published" } },
    { $group: {
      _id: null,
      live: { $sum: 1 },
      fewPhotos: { $sum: { $cond: [{ $lt: [{ $size: { $ifNull: ["$photoIds", []] } }, 3] }, 1, 0] } },
      noShort: { $sum: { $cond: [blank("$shortDescription"), 1, 0] } },
      noSearch: { $sum: { $cond: [{ $or: [blank("$seoTitle"), blank("$seoDescription")] }, 1, 0] } },
    } },
  ]);
  return row ? { live: row.live, fewPhotos: row.fewPhotos, noShort: row.noShort, noSearch: row.noSearch } : { live: 0, fewPhotos: 0, noShort: 0, noSearch: 0 };
}

export async function getCatalogWorkspace(actor: Actor, incomingPage?: string) {
  if (!can(actor, "catalog.view")) throw new AppError("You don't have permission to view the catalog", 403);
  const locationId = await onlineLocationId();
  const parsedPage = catalogQuerySchema.shape.page.safeParse(incomingPage);
  const page = parsedPage.success ? parsedPage.data : 1;
  const preview = (match: Record<string, unknown>) => [{ $match: match }, { $sort: productOrder }, { $limit: 3 }];
  type WorkspaceFacet = {
    counts: { _id: { status: CatalogStatus; hasStock: boolean }; count: number }[];
    ready: CatalogProduct[];
    drafts: CatalogProduct[];
  };
  const [[result], receipts, quality, incoming] = await Promise.all([
    Product.aggregate<WorkspaceFacet>([
      ...catalogProducts(),
      ...catalogStock(locationId),
      { $facet: {
        counts: [{ $group: { _id: { status: "$status", hasStock: { $gt: ["$availableQuantity", 0] } }, count: { $sum: 1 } } }],
        ready: preview({ status: "unlisted", availableQuantity: { $gt: 0 } }),
        drafts: preview({ status: "draft" }),
      } },
    ]),
    recentOnlineStockReceipts(locationId),
    listingQuality(),
    incomingOnlineStock(locationId, page),
  ]);
  const count = (status: CatalogStatus, hasStock?: boolean) => result.counts
    .filter(({ _id }) => _id.status === status && (hasStock === undefined || _id.hasStock === hasStock))
    .reduce((n, row) => n + row.count, 0);
  // "live" counts every published listing, including those currently out of stock.
  // The storefront picks up newly received available stock for existing listings.
  return {
    summary: { live: count("published"), ready: count("unlisted", true), drafts: count("draft"), outOfStock: count("published", false) },
    tasks: [...result.ready, ...result.drafts].map(catalogTask),
    incoming,
    receipts,
    quality,
  };
}

export type CatalogWorkspace = Awaited<ReturnType<typeof getCatalogWorkspace>>;

export async function saveListing(actor: Actor, productId: string, input: unknown): Promise<ListingEditorView> {
  const p = await findProduct(productId);
  const data = listingSchema.parse(input);
  const before = await WebListing.findOne({ productId: p._id }).lean<ListingLean>();
  const clash = await WebListing.exists({ slug: data.slug, productId: { $ne: p._id } });
  if (clash) throw new AppError("Another product already uses this web address. Change the URL.", 409);
  if (!(await photosExist(data.photoIds))) throw new AppError("One of the photos no longer exists. Re-upload it.", 422);
  if (before?.status === "published" && !canPublish(data)) {
    throw new AppError(`A live listing needs: ${missingRequired(data)}. Unpublish it first to save it incomplete.`, 422);
  }
  const { collection, ...rest } = data;
  const after = await WebListing.findOneAndUpdate(
    { productId: p._id },
    { $set: { ...rest, collectionKey: collection, updatedBy: new Types.ObjectId(actor.id) }, $setOnInsert: { productId: p._id, status: "draft" } },
    { upsert: true, returnDocument: "after" },
  ).lean<ListingLean>();
  await writeAudit(actor, { action: before ? "listing.update" : "listing.create", entity: "webListing", entityId: String(after!._id), reference: p.sku, before, after });
  return getListingEditor(actor, productId);
}

export async function setPublished(actor: Actor, productId: string, publish: boolean): Promise<ListingEditorView> {
  const p = await findProduct(productId);
  const l = await WebListing.findOne({ productId: p._id }).lean<ListingLean>();
  if (!l) throw new AppError("Save the listing before publishing it", 404);
  const content = toContent(l);
  if (publish && !canPublish(content)) throw new AppError(`Before publishing, add: ${missingRequired(content)}`, 422);
  await WebListing.updateOne(
    { _id: l._id },
    { $set: { status: publish ? "published" : "draft", publishedAt: publish ? (l.publishedAt ?? new Date()) : l.publishedAt ?? null, updatedBy: new Types.ObjectId(actor.id) } },
  );
  await writeAudit(actor, { action: publish ? "listing.publish" : "listing.unpublish", entity: "webListing", entityId: String(l._id), reference: p.sku });
  return getListingEditor(actor, productId);
}
