import Link from "next/link";
import { PageHeader } from "@/components/admin/PageHeader";
import { StatusBadge } from "@/components/admin/ui";
import { formatINR } from "@/lib/money";
import type { CatalogStatus, CatalogWorkspace, WebReceiptKind } from "@/server/services/catalog";
import { CatalogHomeRefresh } from "./CatalogHomeRefresh";
import { CatalogStatusBadge, onlineQuantity } from "./CatalogStatus";

const catalog = "/admin/catalog";
const live = "/admin/catalog?status=published";
const ready = "/admin/catalog?status=unlisted&availability=in-stock";
const drafts = "/admin/catalog?status=draft";
const outOfStock = "/admin/catalog?status=published&availability=out-of-stock";
const listingHref = (productId: string) => `/admin/catalog/${productId}`;
const shopHref = (slug: string) => `/shop/sarees/${slug}`;

const receiptTime = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit",
});

type Task = CatalogWorkspace["tasks"][number];
type Receipt = CatalogWorkspace["receipts"][number];
type Incoming = CatalogWorkspace["incoming"];
type Summary = CatalogWorkspace["summary"];

/** Task groups in the order the editor should work through them. */
const GROUPS: { status: CatalogStatus; title: string; count: keyof Summary; href: string }[] = [
  { status: "unlisted", title: "New products to prepare", count: "ready", href: ready },
  { status: "draft", title: "Unpublished drafts", count: "drafts", href: drafts },
];

/** How the Godown 2 receipt affected the listing. */
const RECEIPT_KIND: Record<WebReceiptKind, { label: string; message: string; style: string; manual: boolean }> = {
  new: { label: "New product", message: "Stock received. Prepare the website listing before publishing.", style: "border-gold/50 bg-gold-wash text-ink", manual: true },
  draft: { label: "Draft listing", message: "Stock received. Continue preparing the existing listing.", style: "border-gold/50 bg-gold-wash text-ink", manual: true },
  restocked: { label: "Restocked", message: "Updated automatically.", style: "border-leaf/30 bg-leaf-wash text-leaf", manual: false },
  back_in_stock: { label: "Back in stock", message: "Restored automatically.", style: "border-leaf/30 bg-leaf-wash text-leaf", manual: false },
  listed: { label: "Published", message: "Arrived before the listing went live. Updated automatically.", style: "border-leaf/30 bg-leaf-wash text-leaf", manual: false },
};

const linkStyle = "font-semibold underline decoration-line-strong underline-offset-4 hover:decoration-ink";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** One plain line under the title: what needs the editor, or that nothing does. */
function headline(summary: Summary) {
  const parts = [summary.ready ? `${summary.ready} new to prepare` : "", summary.drafts ? `${plural(summary.drafts, "draft")} to finish` : ""].filter(Boolean);
  const waiting = summary.ready + summary.drafts;
  return waiting
    ? `${plural(waiting, "product")} ${waiting === 1 ? "needs" : "need"} you: ${parts.join(", ")}.`
    : "Your listings are up to date.";
}

/** Optional publish-checklist items still missing on live listings. */
function ListingQuality({ quality }: { quality: CatalogWorkspace["quality"] }) {
  if (!quality.live) return null;
  const rows = [
    { label: "Fewer than 3 photos", count: quality.fewPhotos },
    { label: "No short description", count: quality.noShort },
    { label: "No search title or description", count: quality.noSearch },
  ];
  return (
    <section aria-labelledby="catalog-quality" className="panel mt-6 p-5">
      <h2 id="catalog-quality" className="display text-xl">Make live listings better</h2>
      <p className="mt-1 text-sm text-ink-soft">Optional items from the publish checklist. Fuller listings sell better and show up better in search.</p>
      <ul className="mt-3 divide-y divide-line">
        {rows.map((row) => (
          <li key={row.label} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 py-3 text-sm">
            <span className="font-semibold">{row.count ? row.label : <><span className="text-leaf" aria-hidden>✓ </span>{row.label}: none</>}</span>
            <span className="text-ink-soft"><span className="code text-ink">{row.count}</span> of {quality.live}</span>
            <span className="col-span-2 h-1.5 overflow-hidden rounded-full bg-ink/5" aria-hidden>
              <span className="block h-full rounded-full bg-gold" style={{ width: `${((quality.live - row.count) / quality.live) * 100}%` }} />
            </span>
          </li>
        ))}
      </ul>
      <Link href={live} className={"mt-2 inline-block text-sm " + linkStyle}>Open live listings</Link>
    </section>
  );
}

export function ContentEditorHome({ summary, tasks, receipts, quality, incoming }: CatalogWorkspace) {
  const inStock = summary.live - summary.outOfStock;
  const cards = [
    { label: "Published products", value: summary.live, hint: `Visible to customers${summary.outOfStock ? ` · ${inStock} in stock, ${summary.outOfStock} out of stock` : ""}`, href: live, tone: "neutral" },
    { label: "New products to prepare", value: summary.ready, hint: "Stock received at Godown 2, listing to prepare", href: ready, tone: "act" },
    { label: "Unpublished drafts", value: summary.drafts, hint: "Listing started, not published", href: drafts, tone: "act" },
    { label: "Out of stock", value: summary.outOfStock, hint: "Published, sold out at Godown 2", href: outOfStock, tone: "warn" },
  ] as const;
  const groups = GROUPS.map((group) => ({ ...group, total: summary[group.count], items: tasks.filter((t) => t.status === group.status) }))
    .filter((group) => group.items.length > 0);
  const waiting = summary.ready + summary.drafts;

  return (
    <>
      <CatalogHomeRefresh />
      <PageHeader title="Website catalog" description={headline(summary)}
        actions={(
          <div className="flex flex-wrap gap-2">
            <Link href={catalog} className="btn btn-primary min-h-11">Open catalog</Link>
            <Link href="/shop" target="_blank" rel="noopener" className="btn btn-ghost min-h-11">View website <span aria-hidden>↗</span></Link>
          </div>
        )} />

      <section aria-label="Catalog summary" className="mb-8">
        <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {cards.map(({ label, value, hint, href, tone }) => {
            const needsAction = tone !== "neutral" && value > 0;
            return (
              <div key={label} className={"relative rounded-lg border px-4 py-4 transition-colors sm:px-5 "
                + (needsAction ? "border-gold/60 bg-gold-wash/40 hover:bg-gold-wash/70" : "border-line bg-card hover:bg-gold-wash/30")}>
                {needsAction && <span aria-hidden className="absolute inset-y-3 left-0 w-1 rounded-r bg-gold-bright" />}
                <dt className="text-sm text-ink-soft">
                  <Link href={href} className="font-semibold after:absolute after:inset-0 focus-visible:underline">{label}</Link>
                </dt>
                <dd className="mt-1 flex items-baseline gap-2">
                  <span className={"display text-3xl " + (needsAction ? (tone === "warn" ? "text-madder" : "text-leaf") : "")}>{value}</span>
                  <span className="text-xs text-ink-soft">{value === 1 ? "product" : "products"}</span>
                </dd>
                <dd className="mt-1 text-xs text-ink-soft">{hint}</dd>
              </div>
            );
          })}
        </dl>
      </section>

      <IncomingStock incoming={incoming} />

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1.6fr)_minmax(19rem,1fr)]">
        <section aria-labelledby="catalog-tasks">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="catalog-tasks" className="display text-xl">Products requiring your attention</h2>
            {waiting > 0 && <p className="text-sm text-ink-soft">{waiting} {waiting === 1 ? "product needs" : "products need"} content work</p>}
          </div>
          {groups.length === 0 ? (
            <p className="panel px-5 py-4 text-sm text-ink-soft">
              <span className="mr-2 rounded bg-leaf-wash px-2 py-0.5 text-xs font-semibold text-leaf">All clear</span>
              New products appear here once Godown 2 receives the stock.
            </p>
          ) : (
            <div className="space-y-5">
              {groups.map((group) => (
                <section key={group.status} aria-label={group.title}>
                  <header className="mb-2 flex items-baseline justify-between gap-2">
                    <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-soft">{group.title} · {group.total}</h3>
                    {group.total > group.items.length && <Link href={group.href} className={"text-sm " + linkStyle}>See all {group.total}</Link>}
                  </header>
                  <ul className="space-y-3">
                    {group.items.map((task) => <TaskCard key={task.productId} task={task} />)}
                  </ul>
                </section>
              ))}
            </div>
          )}
          <ListingQuality quality={quality} />
        </section>

        <aside aria-labelledby="catalog-stock-updates">
          <h2 id="catalog-stock-updates" className="display mb-3 text-xl">Recently received at Godown 2</h2>
          {receipts.length === 0 ? (
            <p className="panel px-5 py-5 text-sm text-ink-soft">Confirmed Godown 2 receipts will appear here.</p>
          ) : (
            <ul className="panel divide-y divide-line" aria-labelledby="catalog-stock-updates">
              {receipts.map((receipt) => <ReceiptRow key={receipt.productId + (receipt.reference ?? "")} receipt={receipt} />)}
            </ul>
          )}
        </aside>
      </div>
    </>
  );
}

const incomingHref = (page: number) => `/admin?incomingPage=${page}#catalog-incoming`;
const incomingLinkStyle = `text-sm ${linkStyle} after:absolute after:inset-0 after:z-10 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-gold`;

function IncomingStock({ incoming }: { incoming: Incoming }) {
  const { total, pieces, page, pages, rows } = incoming;
  return (
    <section id="catalog-incoming" aria-labelledby="catalog-incoming-title" className="panel mb-8 scroll-mt-4 overflow-hidden">
      <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-4 sm:px-5">
        <h2 id="catalog-incoming-title" className="display text-xl">Incoming to Godown 2</h2>
        {total > 0 && <p className="text-sm font-semibold">{plural(pieces, "piece")} on the way</p>}
      </header>
      {!rows.length ? (
        <p className="border-t border-line px-4 py-3 text-sm text-ink-soft sm:px-5">
          {total ? <Link href={incomingHref(1)} className={linkStyle}>Show the latest transfers</Link> : "Stock on the way to Godown 2 will appear here."}
        </p>
      ) : (
        <ul className="divide-y divide-line border-t border-line" aria-label="Incoming transfers">
          {rows.map((transfer) => (
            <li key={transfer.ref} className="relative">
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 bg-gold-wash/40 px-4 py-3 sm:px-5">
                <div>
                  <h3 className="font-semibold">{transfer.from} <span aria-hidden="true">→</span><span className="sr-only">to</span> {transfer.to}</h3>
                  <p className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-ink-soft">
                    <span className="code">{transfer.ref}</span>
                    <time dateTime={transfer.sentAt}>Sent {receiptTime.format(new Date(transfer.sentAt))}</time>
                  </p>
                </div>
                <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-soft">
                  <StatusBadge status="in_transit" label="In transit" />
                  {transfer.received} of {transfer.sent} received
                </span>
              </div>
              <ul className="divide-y divide-line" aria-label={`Products in ${transfer.ref}`}>
                {transfer.products.map(({ id, sku, quantity, catalog: product }) => (
                  <li key={id} className={`grid grid-cols-2 items-center gap-x-4 gap-y-3 px-4 py-3 sm:grid-cols-[minmax(0,1.2fr)_minmax(7rem,0.5fr)_minmax(0,1fr)] sm:px-5 ${transfer.products.length > 1 ? "relative" : ""}`}>
                    <div className="col-span-2 flex min-w-0 items-center gap-3 sm:col-span-1">
                      <Thumb photoId={product?.coverPhotoId ?? null} className="h-14 w-11" />
                      <div className="min-w-0 break-words">
                        {product
                          ? <Link href={listingHref(product.productId)} className={incomingLinkStyle}>{product.name}</Link>
                          : <p className="text-sm font-semibold">Product details unavailable</p>}
                        {sku && <p className="code mt-0.5 text-xs text-ink-soft">{sku}</p>}
                      </div>
                    </div>
                    <p className="text-sm font-semibold">{plural(quantity, "piece")} on the way</p>
                    {product && (
                      <div className="min-w-0 text-xs">
                        <p className="mb-1 text-ink-soft">Website now</p>
                        <CatalogStatusBadge status={product.status} />
                        <p className="mt-1 text-ink-soft">
                          {product.status === "published"
                            ? (product.availableQuantity ? `${plural(product.availableQuantity, "piece")} available to buy` : "Sold out")
                            : onlineQuantity(product.availableQuantity)}
                        </p>
                        {product.status === "published" && product.slug && (
                          <Link href={shopHref(product.slug)} target="_blank" rel="noopener" className={"relative z-20 mt-1 inline-block " + linkStyle}
                            aria-label={`View ${product.name} on website`}>View on website</Link>
                        )}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
      {rows.length > 0 && pages > 1 && (
        <nav aria-label="Incoming transfer pages" className="flex flex-wrap items-center gap-4 border-t border-line px-4 py-3 text-sm sm:px-5">
          {page > 1 && <Link href={incomingHref(page - 1)} className={linkStyle}>Newer transfers</Link>}
          <span className="text-ink-soft">Page {page} of {pages}</span>
          {page < pages && <Link href={incomingHref(page + 1)} className={linkStyle}>Older transfers</Link>}
        </nav>
      )}
    </section>
  );
}

function Thumb({ photoId, className }: { photoId: string | null; className: string }) {
  return (
    <div className={"grid shrink-0 place-items-center overflow-hidden rounded bg-gold-wash text-center text-[10px] leading-tight text-ink-soft " + className} aria-hidden="true">
      {photoId ? (
        // eslint-disable-next-line @next/next/no-img-element -- authenticated catalog photo, served as a small variant
        <img src={`/api/catalog/photos/${photoId}?size=thumb`} alt="" loading="lazy" className="h-full w-full object-cover object-top" />
      ) : "No photo"}
    </div>
  );
}

function TaskCard({ task }: { task: Task }) {
  const inStock = task.availableQuantity > 0;
  return (
    <li className="panel flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:p-5">
      <div className="flex min-w-0 flex-1 items-start gap-4">
        <Thumb photoId={task.coverPhotoId} className="h-24 w-[4.5rem]" />
        <div className="min-w-0">
          <p className="break-words font-semibold leading-snug">{task.name}</p>
          <p className="mt-1 text-sm text-ink-soft"><span className="code">{task.sku}</span><span aria-hidden className="mx-1.5">·</span>MRP <span className="code">{formatINR(task.mrp)}</span></p>
          <p className={"mt-1 text-sm " + (inStock ? "text-leaf" : "text-madder")}>{onlineQuantity(task.availableQuantity)}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <CatalogStatusBadge status={task.status} />
            <span className="text-xs text-ink-soft">{task.detail}</span>
          </div>
        </div>
      </div>
      <Link href={listingHref(task.productId)} className="btn btn-primary min-h-11 w-full justify-center sm:w-auto sm:shrink-0" aria-label={`${task.action}: ${task.name}`}>
        {task.action}
      </Link>
    </li>
  );
}

function ReceiptRow({ receipt }: { receipt: Receipt }) {
  const kind = RECEIPT_KIND[receipt.kind];
  return (
    <li className={"flex gap-3 px-4 py-3 sm:px-5 " + (kind.manual ? "bg-gold-wash/40" : "")} data-kind={receipt.kind}>
      <Thumb photoId={receipt.photoId} className="h-16 w-12" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
          <p className="min-w-0 break-words text-sm font-semibold">{receipt.name}</p>
          <span className={"shrink-0 whitespace-nowrap rounded border px-1.5 py-0.5 text-[11px] font-semibold " + kind.style}>{kind.label}</span>
        </div>
        <p className="mt-0.5 text-xs text-ink-soft">
          <span className="code">{receipt.sku}</span> · +{receipt.quantity} {receipt.quantity === 1 ? "piece" : "pieces"} received
          {" "}· <span className="code">{receipt.availableQuantity}</span> available at Godown 2
        </p>
        <p className="mt-0.5 text-xs text-ink-soft">
          {receipt.reference && <><span className="code">{receipt.reference}</span> · </>}
          <time dateTime={receipt.receivedAt}>{receiptTime.format(new Date(receipt.receivedAt))}</time>
        </p>
        <p className={"mt-1.5 text-xs " + (kind.manual ? "text-ink" : "text-leaf")}>
          {!kind.manual && <span aria-hidden>✓ </span>}{kind.message}
        </p>
        <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs">
          {receipt.kind === "new" && <Link href={listingHref(receipt.productId)} className={linkStyle} aria-label={`Prepare listing: ${receipt.name}`}>Prepare listing</Link>}
          {receipt.kind === "draft" && <Link href={listingHref(receipt.productId)} className={linkStyle} aria-label={`Continue editing: ${receipt.name}`}>Continue editing</Link>}
          {!kind.manual && <Link href={listingHref(receipt.productId)} className={linkStyle} aria-label={`View listing: ${receipt.name}`}>View listing</Link>}
          {!kind.manual && receipt.slug && (
            <Link href={shopHref(receipt.slug)} target="_blank" rel="noopener" className={linkStyle} aria-label={`View on website: ${receipt.name}`}>View on website ↗</Link>
          )}
        </div>
      </div>
    </li>
  );
}
