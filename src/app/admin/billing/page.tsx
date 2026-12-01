import type { Metadata } from "next";
import { Forbidden, PageHeader } from "@/components/admin/PageHeader";
import { Notice } from "@/components/admin/ui";
import { stateFromGstin } from "@/lib/gst/engine";
import { pageActor } from "@/server/page";
import { activeLocationsFor } from "@/server/services/myLocations";
import { activeTaxRules, getInvoiceSettings } from "@/server/services/taxSettings";
import { Pos } from "./Pos";

export const metadata: Metadata = { title: "Billing" };

export default async function BillingPage({ searchParams }: { searchParams: Promise<{ location?: string }> }) {
  const { actor, allowed } = await pageActor("sales.create");
  if (!allowed) return <Forbidden />;
  const [locations, settings, rules, params] = await Promise.all([activeLocationsFor(actor, ["store", "online"]), getInvoiceSettings(), activeTaxRules(), searchParams]);
  // Physical stores first so the POS opens on a counter, not the online channel.
  const stores = [...locations.filter((l) => l.type === "store"), ...locations.filter((l) => l.type !== "store")]
    .map((location) => ({
      id: String(location._id), code: location.code, name: location.name,
      sellerState: stateFromGstin(location.gstin || settings.gstin) ?? settings.stateCode,
    }));
  const drafts = rules.filter((r) => r.status === "draft").length;
  const taxRules = rules.map(({ name, hsnPrefixes, slabs }) => ({ name, hsnPrefixes, slabs }));
  return (
    <>
      <PageHeader title="Billing" description="Scan each piece, check the total and record payment." />
      {drafts > 0 && (
        <div className="rise mb-4">
          <Notice kind="warn">{drafts} GST rule(s) are still drafts awaiting CA approval. Bills use them as configured; confirm rates before go-live.</Notice>
        </div>
      )}
      {stores.length ? <Pos stores={stores} initialStoreId={stores.find((store) => store.id === params.location)?.id ?? stores[0].id}
        pricesIncludeTax={settings.pricesIncludeTax} roundToRupee={settings.roundToRupee} rules={taxRules} />
        : <Notice kind="warn">Ask your administrator to assign you to a shop.</Notice>}
    </>
  );
}
