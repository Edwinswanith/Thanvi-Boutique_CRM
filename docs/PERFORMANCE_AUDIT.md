# Thanvi Boutique performance audit

## What changed

| Bottleneck | Cause | Change |
| --- | --- | --- |
| Invoice history | The route fetched up to 300 full invoices, sorted company-wide invoices without a matching index, and rendered every row. | It projects the fields needed by the table and loads 25 rows with stable pagination. The API keeps its invoice array and provides pagination metadata. The invoice detail stays a full authoritative read. |
| Catalog at larger volumes | The default list joined listings and counted WEB stock for each design before pagination. | The default list selects the page first. Listing totals are counted separately and include only linked products. Searches and status filters apply WEB availability before pagination when the filter uses it. |
| Barcode and product lookup | The barcode path read the same piece twice. Scoped search built a location-wide list of product IDs and carried it into separate page and count queries. | Exact barcode reads use the unique index, with related reads in parallel. Scoped search tests only matching products against the actor’s locations and counts availability for the visible page. |
| Home dashboards | Home ran the full sales report, forecast, and margin queries for two sales figures. It also loaded stock rows and count snapshots that the dashboard never displayed. | Home reads its own sales totals, live available and incoming counts, and at most five pending count reviews. Full analytics stay on Reports. |
| POS | Every scan loaded a general inventory record. A 200 ms timer and a server quote followed bill changes. | One scoped scan returns code, name, HSN, and MRP. The existing GST engine previews totals locally. The server reprices independently at payment and rejects a changed total before creating an invoice or moving stock. |
| Transfer scanning | Planned dispatch sent the entire verified list on each scan. Receipt verification loaded the full transfer’s piece array. | The scanner sends one barcode and checks quantities in the interface using the verified results. Receipt verification projects only the matching piece. Final dispatch and receipt still validate the submitted pieces inside the transaction. |
| Barcode printing | A printable sheet looked up each tag separately and shipped the barcode-rendering library to the browser. | The sheet reads all eligible rows in one scoped query and renders Code 39 on the server. The editable numbering preview still renders in the browser. |
| Authentication and database access | Each protected request loaded the user and role in separate database reads. Login also sequenced the bookkeeping write and actor read. | A projected indexed join resolves the active user and current role in one read. Login overlaps independent operations. Server pages share the actor and location lookup within the request. |
| Storefront and product media | The homepage fetched the same catalog twice. Product metadata and the page repeated the same data lookup. Small CRM cards loaded original files, and the gallery eagerly mounted hidden desktop photos. | Server renders reuse the same request’s data. CRM cards use 320-pixel WebP thumbnails. Public photos use responsive variants, and alternate card photos are loaded on hover. Original uploads remain in GridFS. |

## Index and caching decisions

- The existing unique indexes on SKU, barcode, transfer reference, invoice number, role, user email, and listing slug remain in use. The two new indexes are `items { productId: 1, locationId: 1, status: 1 }` and `invoices { createdAt: -1, _id: -1 }`. The index migration is additive and has no record rewrites. [MongoDB compound indexes](https://www.mongodb.com/docs/manual/core/indexes/index-types/index-compound/)
- Public listing data, location options, and actor information are reused only within a server render. A later request reads the current publication, stock, and permission state. Each Next.js process reuses its own Mongoose connection across requests and development reloads. The connection uses the driver pool defaults and a 15-second server selection timeout. A failed initial connection clears the shared promise so a later request can retry. [Next.js request memoization](https://nextjs.org/docs/15/app/guides/caching)
- Image derivatives use a bounded process cache keyed by immutable file ID and size. The media handler checks current publication or role access before returning bytes or a conditional response. Public variants use revalidation and authenticated variants use a private cache policy. GridFS holds the originals. [Next.js image caching](https://nextjs.org/docs/15/app/api-reference/components/image#minimumcachettl)
- Inventory movements, checkout, invoice calculation, payment state, and role changes keep fresh database reads. The stock ledger and final transaction checks are authoritative. No staff grants, payments, or stock quantities are shared through an application cache.
- `THANVI_SERVER_TIMING=1` adds authorization and service durations to guarded API responses and logs slow requests using method, permission, status, and duration. The log omits URLs, inputs, customer details, and payment data.

## How to reproduce

Run from the repository root using the installed packages. The performance runner starts its own isolated MongoDB replica set, seeds the existing browser-test fixtures, adds synthetic data, and stops its own test server when finished. It writes measurements under the operating system’s temporary directory.

```powershell
node node_modules/next/dist/bin/next build
node scripts/performance/run.cjs after
```

Set `MONGOMS_SYSTEM_BINARY` to an installed compatible MongoDB binary if the test runner cannot download one. Use the unoptimized build with the same runner and the `before` argument for a fresh baseline. Port 3110 is reserved for the isolated benchmark.

For a local production demo, use the configured demo database and sign in with the usual CRM account. The storefront is at `/shop` and the CRM is at `/admin` on that port.

```powershell
node node_modules/next/dist/bin/next build
node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 3120
```

## Measurement setup

- Both production builds ran on the same Windows workstation with Node v20.19.6, 16 logical CPUs, and approximately 63 GiB of RAM. The ten local role/storefront ports shared one proxy process and one Next.js development process. The development process used approximately 8.5 GiB of resident memory in an audit snapshot.
- Demo reads used the existing MongoDB Atlas database. A development and a production stream ran side by side. Each row used one first observation and six warm samples. HTTP time covers the full response. The first development requests include whatever compilation was needed in the running server.
- Writes and load testing used a fresh local MongoDB 8.2 replica set per build with the same synthetic data sizes. Each isolated serial row used nine measured samples after warm-up. MongoDB command monitoring counted completed commands and summed their durations, including parallel commands. That sum can exceed HTTP latency.
- Latencies below use milliseconds, as p50 / p95. The small warm samples make p95 sensitive to individual outliers. Negative improvement means that sample was slower.

## Demo production response times

| Workflow | Original p50 / p95 | Optimized p50 / p95 | Improvement p50 / p95 | Remaining cost |
| --- | --- | --- | --- | --- |
| Login | 316.1 / 333.4 | 253.4 / 266 | 20% / 20% | Password verification and Atlas round trips |
| Owner dashboard | 345.2 / 782.3 | 272.3 / 1,515.2 | 21% / -94% | Transfer tasks and Atlas latency |
| Manager Head dashboard | 183.1 / 641.4 | 145.6 / 850.8 | 20% / -33% | Transfer tasks and Atlas latency |
| Godown 1 receiving | 113.8 / 346.2 | 87.9 / 195.5 | 23% / 44% | Vendor, location, and bin reads |
| Godown 2 distribution | 164.2 / 404.3 | 139.4 / 148.3 | 15% / 63% | Live stock and transfer tasks |
| Shop Manager dashboard | 174 / 366.9 | 143.5 / 288.9 | 18% / 21% | Scoped stock and transfer tasks |
| Salesperson POS | 90.8 / 92.3 | 64.8 / 65.7 | 29% / 29% | Live tax and store settings |
| Content Editor catalog | 137.7 / 210 | 129.5 / 136.2 | 6% / 35% | Filtered catalog and media loading |
| Vendor portal | 122.5 / 129.1 | 97.5 / 100.6 | 20% / 22% | Supplier delivery and payment summaries |
| Barcode search | 232.8 / 236.6 | 82.1 / 109.3 | 65% / 54% | Unique lookup plus matching product results |
| Product search | 130.4 / 147.5 | 81.7 / 157.2 | 37% / -7% | Substring matching |
| Product inventory details | 139.6 / 391.1 | 115.5 / 118 | 17% / 70% | Live piece and bin summaries |
| Transfer list | 141.8 / 152.4 | 114.9 / 126.1 | 19% / 17% | Scoped queue and receipt summaries |
| Transfer details | 166.5 / 169.4 | 146.9 / 385.5 | 12% / -128% | Status, pieces, and permissions |
| Invoice history | 760.4 / 889.5 | 69.2 / 76.5 | 91% / 91% | Page count and HTML |
| Invoice retrieval | 138.7 / 145.8 | 65 / 81 | 53% / 44% | Full immutable invoice |
| Reports | 346.4 / 497.6 | 240.2 / 367.1 | 31% / 26% | Requested sales, forecast, and margin aggregation |
| Homepage | 206 / 413.8 | 92.3 / 114.8 | 55% / 72% | Catalog, static assets, and media |
| Product listing | 120 / 213.6 | 89.8 / 91.1 | 25% / 57% | Published listing and availability |
| Product page | 171.5 / 207.9 | 165.1 / 194.6 | 4% / 6% | Published detail, related products, and gallery |

The demo invoice page shrank from 512 KiB to 63 KiB of uncompressed HTML. Company-wide dashboards improved at the median but had larger p95 spikes in this Atlas sample. Isolated results separate query work from variability on the demo host.

## Development and production

| Workflow | First observed dev before → after | Dev before p50 / p95 | Dev after p50 / p95 | Prod after p50 / p95 |
| --- | --- | --- | --- | --- |
| Owner dashboard | 485 → 375 | 687 / 879.1 | 425.2 / 1,352.3 | 272.3 / 1,515.2 |
| Godown 1 receiving | 9,065 → 8,705 | 264.8 / 4,337.1 | 184.6 / 268.9 | 87.9 / 195.5 |
| Salesperson POS | 4,930 → 806 | 192.4 / 211.4 | 173 / 419.7 | 64.8 / 65.7 |
| Barcode search | 6,880 → 6,074 | 290.1 / 1,920.2 | 113 / 145.9 | 82.1 / 109.3 |
| Invoice history | 4,651 → 3,286 | 1,354.8 / 10,023.4 | 236.7 / 270.3 | 69.2 / 76.5 |
| Reports | 8,456 → 9,259 | 563.5 / 601.6 | 504.3 / 527.4 | 240.2 / 367.1 |
| Homepage | 5,021 → 16,541 | 393.9 / 2,356.3 | 365.4 / 5,512.3 | 92.3 / 114.8 |
| Product listing | 10,754 → 7,442 | 317.2 / 426.4 | 332 / 399.9 | 89.8 / 91.1 |
| Product page | 8,123 → 1,221 | 351.1 / 2,354.6 | 316.4 / 517.3 | 165.1 / 194.6 |

Production server readiness on the demo port was 969 → 874 ms. Direct Atlas ping was 25 / 114.1 → 43.8 / 159.7 ms. The long-lived development server’s first-route times varied with recompilation and should be compared separately from warm production reads.

## Browser and asset measurements

| Workflow | Heading visible ms | LCP ms | Resource requests | JS KiB | Image KiB |
| --- | --- | --- | --- | --- | --- |
| Owner dashboard | 709 → 495 | 660 → 504 | 26 → 11 | 117 → 113 | 0 → 0 |
| Salesperson POS | 212 → 148 | 212 → 128 | 18 → 15 | 121 → 122 | 0 → 0 |
| Content Editor catalog | 431 → 198 | 560 → 212 | 31 → 23 | 113 → 113 | 1391 → 182 |
| Homepage | 527 → 286 | 516 → 136 | 31 → 25 | 143 → 143 | 196 → 457 |
| Product listing | 371 → 796 | 300 → 796 | 34 → 26 | 144 → 144 | 220 → 460 |
| Product page | 508 → 507 | 532 → 264 | 21 → 22 | 145 → 145 | 0 → 120 |

The browser comparison used a fresh mobile-sized Chrome context per route on the unthrottled workstation. The table records the original build and the first optimized browser sample before the final image-width adjustment. Resource timing only counts image-initiated requests in the image column, so preload and lazy-load timing can change what is included. These are lab observations. They do not establish a field p75 for LCP. The Next.js build’s first-load metric for barcode labels fell from 352 KB to 103 KB by moving SVG generation to the server.

Follow-up at the same mobile viewport found that a 384-pixel request was rounding up to 480 pixels. Across six published covers, the median changed from 37,823 to 28,708 bytes (24% lower) after allowing the exact width. The original Next optimizer returned a median of 27,445 bytes at 384 pixels. Across seven collection loads, the median image payload fell from 395 KiB to 285 KiB compared with the first optimized sample. Final lab LCP was 268 ms at p50 and 312 ms at p75. The largest sample was 588 ms.

## Warm browser interactions

| Interaction | Final p50 / p95 | Proposed target |
| --- | --- | --- |
| POS Enter to visible scan acknowledgement | 8.6 / 15.8 ms | Under 100 ms |
| POS Enter to visible verified piece | 25 / 32.5 ms | Lookup p95 under 200 ms |
| Owner Reports to Home | 45.2 / 46.5 ms | Warm navigation under 500 ms |
| Owner Home to Reports | 105.4 / 117 ms | Warm navigation under 500 ms |

These final-only samples used desktop Chromium, a production build, and an isolated local MongoDB replica set. Each row used 12 warm interactions. The browser captured the click or Enter event and sampled the visible heading or scan message on animation frames. The browser navigation results include normal Next.js link prefetching.

## Isolated production at 100,000 synthetic pieces

| Workflow | Original p50 / p95 | Optimized p50 / p95 | Improvement p50 / p95 | Remaining cost |
| --- | --- | --- | --- | --- |
| Exact piece API | 6.5 / 7 | 4.6 / 5.7 | 29% / 19% | Product, vendor and bin for inventory view |
| Barcode search | 28 / 30.9 | 16.7 / 18 | 40% / 42% | Matching-product query runs alongside the lookup |
| SKU search | 66.9 / 81.9 | 23.3 / 23.7 | 65% / 71% | Role-scoped product summary |
| Scoped partial product search | 65.2 / 80.5 | 23.8 / 25 | 63% / 69% | Regular-expression candidate scan |
| Product inventory details | 14.2 / 16 | 12.9 / 14.1 | 9% / 12% | Current scope and stock counts |
| Owner dashboard | 184.8 / 192.6 | 30.3 / 32.9 | 84% / 83% | Live transfer and inventory summaries |
| Manager Head dashboard | 101.4 / 109.7 | 28.5 / 31 | 72% / 72% | Live tasks and counts |
| Content Editor catalog | 1,097.1 / 1,135.8 | 31.3 / 31.8 | 97% / 97% | Page-level stock and listing reads |
| Invoice history | 90.3 / 91.2 | 18.1 / 19.5 | 80% / 79% | Paged HTML and matching invoice count |
| Invoice list API | 18.2 / 21.9 | 7.3 / 8 | 60% / 63% | Paged summaries and count |
| Invoice preview | 16.3 / 19.6 | 6.9 / 7.6 | 58% / 61% | Server quote for explicit repricing |
| Storefront homepage | 20 / 21.2 | 14.4 / 15.2 | 28% / 28% | Published products and their live availability |
| Storefront collections | 16.4 / 17.7 | 13.7 / 14.5 | 16% / 18% | Fresh published list |
| Storefront product | 20.8 / 23.6 | 16 / 26.2 | 23% / -11% | Related products and sample variation |
| POS scan path | 6.5 / 7 | 3.2 / 3.7 | 51% / 47% | Before uses general piece API. After uses the billing-only read. |

## Isolated stock and sales writes

| Workflow | Original p50 / p95 | Optimized p50 / p95 | Improvement p50 / p95 | Remaining cost |
| --- | --- | --- | --- | --- |
| Vendor stock receipt | 16.6 / 53.7 | 13.6 / 25 | 18% / 53% | Transaction, number series or ledger write |
| Transfer creation | 19.4 / 27.9 | 10.3 / 15.3 | 47% / 45% | Transaction, number series or ledger write |
| Dispatch barcode verification | 6.3 / 7.6 | 4.4 / 5.9 | 30% / 22% | Permission and live barcode checks |
| Dispatch confirmation | 25.7 / 30.4 | 11.9 / 12.9 | 54% / 58% | Transaction, number series or ledger write |
| Receipt barcode verification | 6.3 / 9 | 4.6 / 5.5 | 27% / 39% | Permission and live barcode checks |
| Receipt confirmation | 22.5 / 28.5 | 11.7 / 13 | 48% / 54% | Transaction, number series or ledger write |
| Invoice creation | 29.9 / 34.2 | 14.2 / 18.1 | 53% / 47% | Transaction, number series or ledger write |

The server quote API remains available for explicit repricing. The browser test verified zero quote requests while editing discounts and confirmed the expected bill total before payment. Each physical scan is acknowledged by the input queue. Chrome tests exercised keyboard-style scanner input and rapid consecutive tags.

## Scale comparison

| Synthetic designs | Synthetic pieces | Synthetic invoices | Catalog p50 / p95 | Scoped partial search | Owner dashboard | Invoice history |
| --- | --- | --- | --- | --- | --- | --- |
| 100 | 1,000 | 250 | 40.8 / 44.2 → 29.3 / 34.7 | 11.1 / 11.6 → 6.5 / 6.9 | 80 / 126.2 → 20.8 / 21.9 | 99.7 / 125.4 → 17.9 / 20.6 |
| 1,000 | 10,000 | 2,500 | 135.3 / 140.3 → 26.9 / 27.7 | 13.5 / 15.6 → 7.6 / 8 | 74.7 / 76.6 → 17.2 / 17.6 | 92.7 / 111.8 → 16.3 / 17.5 |
| 10,000 | 1,00,000 | 20,000 | 1,097.1 / 1,135.8 → 31.3 / 31.8 | 65.2 / 80.5 → 23.8 / 25 | 184.8 / 192.6 → 30.3 / 32.9 | 90.3 / 91.2 → 18.1 / 19.5 |

The standard demo test seed was also present in each isolated stage. Invoice dates and amounts were synthetic, with multiple godowns and shops. The catalog scale figure is the default CRM list; the storefront retained its representative demo listings.

## MongoDB work at the largest stage

| Workflow | Median commands before → after | p95 sum of DB command durations in ms | Response bytes before → after |
| --- | --- | --- | --- |
| Exact piece API | 7 → 5 | 3 → 4 | 549 → 549 |
| Barcode search | 12 → 7 | 47 → 18 | 690 → 690 |
| SKU search | 15 → 11 | 116 → 29 | 869 → 869 |
| Scoped partial product search | 8 → 4 | 111 → 23 | 1,650 → 1,650 |
| Product inventory details | 10 → 9 | 10 → 8 | 28,567 → 28,567 |
| Owner dashboard | 28 → 18 | 619 → 77 | 24,777 → 24,777 |
| Manager Head dashboard | 21 → 12 | 380 → 50 | 22,563 → 22,563 |
| Content Editor catalog | 5 → 6 | 1,117 → 19 | 1,36,752 → 1,36,752 |
| Invoice history | 6 → 5 | 13 → 10 | 5,29,679 → 64,973 |
| Invoice list API | 5 → 4 | 13 → 6 | 67,186 → 5,804 |
| Invoice preview | 7 → 6 | 15 → 8 | 456 → 456 |
| Storefront homepage | 10 → 5 | 13 → 6 | 1,14,474 → 99,632 |
| Storefront collections | 6 → 5 | 11 → 6 | 1,24,297 → 1,11,632 |
| Storefront product | 13 → 9 | 25 → 12 | 71,743 → 68,320 |
| POS scan path | 7 → 2 | 3 → 2 | 549 → 113 |

## Execution plans

| Read | Documents examined before → after | Keys examined before → after | Optimized index |
| --- | --- | --- | --- |
| barcode | 1 → 1 | 1 → 1 | code_1 |
| sku | 1 → 1 | 1 → 1 | sku_1 |
| partialName | 10,028 → 10,028 | 0 → 0 | Collection scan |
| webAvailability | 10 → 0 | 10 → 1 | productId_1_locationId_1_status_1 |
| invoiceHistory | 22,193 → 25 | 0 → 25 | createdAt_-1__id_-1 |

The explain sample for invoice history returns 25 rows in both plans to isolate the index effect. The original UI rendered up to 300. The WEB lookup was covered by the new compound index in the isolated explain. The partial-name sample still examined the product collection. The optimized scoped endpoint avoids a separate location-wide distinct query and checks candidate products against the scoped stock index.

## Concurrent operations

| Concurrent workflows | Workflow p50 / p95 before → after | Barcode p95 before → after | Manager Head p95 before → after | Sales reconciled |
| --- | --- | --- | --- | --- |
| 1 | 232.9 / 232.9 → 123.6 / 123.6 | 22.1 → 21.2 | 93.2 → 30.9 | 1 / 1 |
| 5 | 494.1 / 547.8 → 305.8 / 321.4 | 71.7 → 34.7 | 233.8 → 88.2 | 5 / 5 |
| 10 | 971.8 / 1,051.8 → 602.7 / 700.5 | 122.4 → 61.9 | 439.8 → 184.7 | 10 / 10 |
| 25 | 2,550.5 / 2,766.5 → 1,588.8 / 1,797.4 | 293.7 → 137.6 | 1,099.6 → 323.4 | 25 / 25 |

Each worker used a role-appropriate fixture session, looked up stock, loaded the dashboard, created and dispatched a transfer, received it, billed the piece, and posted a separate vendor receipt. The test reconciled sold pieces, distinct invoices, and ledger rows. Competing attempts produced one invoice with HTTP 201 and 409, one dispatch with HTTP 200 and 409, and one receipt with HTTP 200 and 409. Each movement was recorded once.

## Regression results

- 221 unit and integration tests and 43 Chromium tests passed. Type checking, production build, and lint for the changed paths passed. The final Chromium run used a separate application port and artifact directory. The unit/integration run used Vitest JSON reporting because the installed reporter’s error formatting uses a Node API unavailable on Node 20.
- Checks covered fresh role permissions, scoped paging, the vendor and customer flow, planned and direct transfers, partial receipts and shortages, WEB stock, billing totals and conflicting payments, saved website content, unpublishing, media access, and barcode reprinting.
- Mutating test workloads used the isolated replica sets. The demo read check found TB1000, ten receiving ledger entries for GRN-00029, received transfers TR-00014 through TR-00016, and closed invoices SH1-00002 through SH1-00004. Demo sign-in retained normal login timestamp bookkeeping. Two additive indexes were verified separately.

## Remaining costs and limits

- At 25 simultaneous workflows, shared transfer and invoice number series can still queue transactional writes. Keep numbering and stock checks atomic. The benchmark does not extrapolate throughput beyond the tested concurrency or guarantee sub-500 ms writes during bursts.
- Arbitrary substring searches retain a collection scan for the name match. If broader searches miss the target as the catalog grows, measure Atlas Search with the same matching and role-scope tests before adding another index or service.
- Atlas round-trip and scheduler spikes affect tail latency. If a production host still shows similar delays, benchmark it in the same region as the database. The single shared process and current pool served the tested load. The audit found no reason to add Redis or increase the pool.
- Vendor deliveries and invoices in the supplier portal already use paging. Vendor portal timings used the demo supplier population. The internal vendor master reads the supplier list, and the internal payables list caps results at 500. Large supplier populations were outside the scale test. Reports aggregate invoice rows within the selected date range and return summaries.
- Browser proofs use HID-style keyboard events. Physical scanners, receipt printers, external payment gateways, throttled mobile devices, and field performance percentiles were outside the measured lab run.
- Use a Node version supported by the installed Vitest package, such as Node 22.12 or later in the 22 series, for the default CLI reporter. The benchmarks kept Node v20.19.6 on both builds for comparison.

## Files modified

- Auth, API timing, and scope reuse `src/server/auth/actor.ts`, `src/server/guard.ts`, `src/server/services/myLocations.ts`.
- Indexes and dashboards `src/models/Item.ts`, `src/models/Invoice.ts`, `src/server/seed/migrations.ts`, `src/app/admin/page.tsx`, `src/server/services/analytics.ts`, `src/server/services/dashboardActivity.ts`, `src/server/services/stockCounts.ts`.
- Inventory and transfer services `src/server/services/inventorySearch.ts`, `src/server/services/items.ts`, `src/server/services/productInventory.ts`, `src/server/services/stock.ts`, `src/server/services/transfers.ts`, `src/server/services/labelReprints.ts`.
- Inventory and transfer screens `src/app/admin/inventory/products/[id]/page.tsx`, `src/app/admin/inventory/labels/page.tsx`, `src/app/admin/inventory/SearchResults.tsx`, `src/app/admin/transfers/[id]/DispatchWorkspace.tsx`, `src/components/Barcode.tsx`.
- Billing logic and APIs `src/lib/gst/billing.ts`, `src/lib/validation/billing.ts`, `src/server/services/invoices.ts`, `src/server/services/invoicePieces.ts`, `src/server/services/invoiceLifecycle.ts`, `src/app/api/invoices/route.ts`, `src/app/api/invoices/items/[code]/route.ts`.
- Billing screens `src/app/admin/billing/page.tsx`, `src/app/admin/billing/Pos.tsx`, `src/app/admin/billing/invoices/page.tsx`.
- Catalog and storefront data `src/server/services/catalog.ts`, `src/server/services/storefront.ts`, `src/app/admin/catalog/page.tsx`, `src/components/admin/catalog/ContentEditorHome.tsx`, `src/app/shop/page.tsx`.
- Images `src/server/services/photoVariants.ts`, `src/lib/photoWidths.ts`, `src/app/api/catalog/photos/[id]/route.ts`, `src/app/api/media/[id]/route.ts`, `src/app/api/uploads/[id]/route.ts`, `src/components/shop/PublishedPhoto.tsx`, `src/components/shop/ProductCard.tsx`, `src/components/shop/Gallery.tsx`, `src/components/shop/BagView.tsx`, `src/components/shop/CartDrawer.tsx`, `package.json`, `package-lock.json`.
- Tests and evidence `tests/integration/billing.test.ts`, `tests/integration/analytics.test.ts`, `tests/integration/services.test.ts`, `tests/unit/storefront.test.ts`, `e2e/catalog.spec.ts`, `e2e/inventory-billing.spec.ts`, `scripts/performance/run.cjs`, `scripts/performance/fixtures.cjs`, `scripts/performance/monitor.cjs`.
