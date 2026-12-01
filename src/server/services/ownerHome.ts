import type { OwnerMoney } from "@/lib/headHome";
import { can, type Actor } from "@/server/actor";
import { salesOverview } from "./analytics";
import { payablesSummary } from "./payables";

const TOP_VENDORS = 3;

/**
 * Owner-only money panels for the Owner Home: 30-day gross margin, the 7-day
 * forecast range and vendor dues. Reuses the Reports and Vendor dues services,
 * so cost and dues stay limited to confidential roles exactly as before.
 * Read once per page load (not on the 10-second refresh): these change slowly.
 */
export async function getOwnerMoney(actor: Actor, locationId?: string): Promise<OwnerMoney> {
  const [overview, dues] = await Promise.all([
    salesOverview(actor, { range: "30d", locationId: locationId ?? null }),
    can(actor, "payables.view") ? payablesSummary(actor) : null,
  ]);
  const { total, low, high, confidence, basisDays } = overview.forecast;
  return {
    margin: overview.margin ? { pct: overview.margin.pct, coveredPct: overview.margin.coveredPct } : null,
    forecast: { total, low, high, confidence, basisDays },
    dues: dues ? {
      pending: dues.pending, overdue: dues.overdue, overdueBills: dues.overdueBills, drafts: dues.drafts, paidLast30: dues.paidLast30,
      top: dues.topVendors.slice(0, TOP_VENDORS).map((vendor) => ({ name: vendor.vendorName, pending: vendor.pending })),
      includesSample: dues.hasDemo,
    } : null,
  };
}
