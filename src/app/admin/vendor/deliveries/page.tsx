import type { Metadata } from "next";
import { Forbidden, PageHeader } from "@/components/admin/PageHeader";
import { DeliveryTable, VendorPagination, VendorUnassigned, vendorPage } from "@/components/admin/vendor/VendorWorkspace";
import { pageActor } from "@/server/page";
import { getVendorDeliveries } from "@/server/services/vendorPortal";

export const metadata: Metadata = { title: "Deliveries" };

export default async function VendorDeliveriesPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const { actor } = await pageActor();
  if (actor.role.slug !== "vendor") return <Forbidden />;
  const page = vendorPage((await searchParams).page);
  const data = await getVendorDeliveries(actor, page);
  if (!data) return <VendorUnassigned title="Deliveries" />;
  return (
    <>
      <PageHeader title="Deliveries" description="See what the boutique confirmed receiving from your business." />
      <DeliveryTable rows={data.rows} />
      <VendorPagination page={page} total={data.totals.lines} href="/admin/vendor/deliveries" />
    </>
  );
}
