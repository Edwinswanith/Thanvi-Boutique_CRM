import type { ReactNode } from "react";
import type { RequestedProduct } from "@/server/services/transfers";

export function TransferProductRow({ transferId, product, children }: {
  transferId: string;
  product: Pick<RequestedProduct, "name" | "sku" | "photoId">;
  children: ReactNode;
}) {
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-3 py-3 first:pt-0 last:pb-0">
      <div className="flex min-w-40 flex-1 items-center gap-3">
        {product.photoId && (
          // eslint-disable-next-line @next/next/no-img-element -- Transfer-scoped image from GridFS.
          <img className="h-16 w-14 shrink-0 rounded object-cover" src={`/api/transfers/${transferId}/photos/${product.photoId}`}
            alt={product.name} width={56} height={64} />
        )}
        <div className="min-w-0">
          <p className="font-semibold break-words">{product.name || "Requested product"}</p>
          <p className="code text-xs text-ink-soft">{product.sku ? `SKU ${product.sku}` : "SKU unavailable"}</p>
        </div>
      </div>
      {children}
    </li>
  );
}

export function ProductQuantities({ metrics }: { metrics: readonly (readonly [string, number | string])[] }) {
  return (
    <dl className={`grid w-full divide-x divide-line rounded-md border border-line bg-paper sm:w-auto ${metrics.length === 5 ? "grid-cols-3 sm:grid-cols-5" : "grid-cols-4"}`}>
      {metrics.map(([label, value]) => (
        <div key={label} className="flex flex-col justify-between px-1.5 py-1.5 text-center sm:px-3">
          <dt className="text-xs text-ink-soft">{label}</dt>
          <dd className="code mt-0.5 font-semibold">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function RequestedProducts({ transferId, location, products, verifiedCounts, planned, requestApproval, approvedRequest, actions }: {
  transferId: string;
  location: string;
  products: RequestedProduct[];
  verifiedCounts?: ReadonlyMap<string, number>;
  planned?: boolean;
  requestApproval?: boolean;
  approvedRequest?: boolean;
  actions?: ReactNode;
}) {
  if (!products.length && !actions) return null;
  return (
    <section className="panel p-4 sm:p-5" aria-labelledby="requested-products">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="display text-xl" id="requested-products">{planned ? "Planned products" : "Requested products"}</h2>
        {actions}
      </div>
      {products.length > 0 && <ul className="divide-y divide-line">
        {products.map((product, index) => {
          const verified = verifiedCounts?.get(product.productId ?? "") ?? 0;
          const metrics = approvedRequest ? [
            ["Requested", product.qty], ["Approved", product.qty], ["Dispatchable", product.available ?? "—"],
            ["Verified", verified], ["Remaining", product.qty - verified],
          ] as const : [
            [planned ? "Planned" : "Requested", product.qty], ["Available", product.available ?? "—"],
            ["Verified", verified], ["Remaining", product.qty - verified],
          ] as const;
          const short = (requestApproval || approvedRequest) && product.available !== null
            ? Math.max(0, product.qty - product.available) : 0;
          return (
            <TransferProductRow key={product.productId ?? index} transferId={transferId} product={product}>
              {verifiedCounts || approvedRequest ? (
                <ProductQuantities metrics={metrics} />
              ) : (
                <div className="text-sm text-ink-soft">
                  <p><strong className="text-ink">{product.qty}</strong> {planned ? "planned" : "requested"}</p>
                  <p>{product.available === null ? "Source availability unavailable" : `${product.available} available at ${location}`}</p>
                </div>
              )}
              {short > 0 && <p className="w-full text-sm font-semibold text-madder">{short} {short === 1 ? "piece" : "pieces"} short</p>}
            </TransferProductRow>
          );
        })}
      </ul>}
    </section>
  );
}
