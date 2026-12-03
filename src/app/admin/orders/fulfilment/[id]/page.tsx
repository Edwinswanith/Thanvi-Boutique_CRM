import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Forbidden, PageHeader } from "@/components/admin/PageHeader";
import { OrderFulfilmentWorkspace } from "@/components/admin/orders/OrderFulfilmentWorkspace";
import { Notice } from "@/components/admin/ui";
import { AppError } from "@/lib/api";
import { canFulfilOnlineOrders, ONLINE_ORDERS_HREF } from "@/lib/onlineOrders";
import { pageActor } from "@/server/page";
import { getOnlineFulfilmentOrder } from "@/server/services/orderFulfilment";

export const metadata: Metadata = { title: "Fulfil online order" };

export default async function FulfilmentOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { actor } = await pageActor();
  const { id } = await params;
  let order;
  try {
    order = await getOnlineFulfilmentOrder(actor, id);
  } catch (error) {
    if (error instanceof AppError && error.status === 404) notFound();
    if (error instanceof AppError && error.status === 403) return <Forbidden />;
    if (error instanceof AppError && error.status === 409) return <Notice kind="warn">{error.message}</Notice>;
    throw error;
  }

  return (
    <>
      <Link href={ONLINE_ORDERS_HREF} className="mb-3 inline-block text-sm text-ink-soft hover:underline">‹ Online orders</Link>
      <PageHeader title="Online order" description={`Fulfil from ${order.location}`} />
      <OrderFulfilmentWorkspace order={order} canWork={canFulfilOnlineOrders(actor)} />
    </>
  );
}
