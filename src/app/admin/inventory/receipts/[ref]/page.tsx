import type { Metadata } from "next";
import Link from "next/link";
import { Forbidden, PageHeader } from "@/components/admin/PageHeader";
import { AppError } from "@/lib/api";
import { can } from "@/server/actor";
import { pageActor } from "@/server/page";
import { canPrintLabels } from "@/server/services/productInventory";
import { getReceiptSummary } from "@/server/services/receipts";
import { ReprintButton } from "../../products/[id]/ReprintDialog";
import { ReceiptPanel } from "../../receive/ReceiptPanel";

export const metadata: Metadata = { title: "Goods receipt" };

/** A past goods receipt, read back from the stock ledger. Survives refreshes, navigation and sign-out. */
export default async function ReceiptPage({ params }: { params: Promise<{ ref: string }> }) {
  const { actor, allowed } = await pageActor("inventory.view");
  if (!allowed) return <Forbidden />;
  const ref = decodeURIComponent((await params).ref);
  try {
    const receipt = await getReceiptSummary(actor, ref);
    const productHref = can(actor, "products.view") ? `/admin/inventory/products/${receipt.product.id}?tab=receipts` : null;
    const stockHref = productHref ?? `/admin/inventory/items/${encodeURIComponent(receipt.codes[0] ?? "")}`;
    return (
      <>
        <PageHeader eyebrow="Inventory · Goods receipt" title={receipt.receiptRef} description={`${receipt.product.name} · ${receipt.codes.length} piece(s) from ${receipt.vendor.name}`} />
        <div className="max-w-md">
          <ReceiptPanel receipt={receipt} stockHref={stockHref} historical actions={canPrintLabels(actor) ? (
            <ReprintButton request={{ source: "receipt", receiptRef: receipt.receiptRef }} className="btn btn-primary min-h-11 w-full"
              label="Reprint labels from this receipt" />
          ) : <p className="text-sm text-ink-soft">Your role can view receipts but not print labels.</p>} />
          {productHref && <Link href={productHref} className="mt-3 inline-block text-sm underline">‹ Back to product</Link>}
        </div>
      </>
    );
  } catch (err) {
    const msg = err instanceof AppError ? err.message : "Could not load this receipt";
    return <div className="panel mx-auto mt-16 max-w-md p-8 text-center"><p className="display text-2xl">{msg}</p></div>;
  }
}
