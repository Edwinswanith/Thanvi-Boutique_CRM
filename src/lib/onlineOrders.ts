import { isOwnerAdmin } from "@/lib/rbac/permissions";
import { can, type Actor } from "@/server/actor";

export const ONLINE_STOCK_CODE = "GD2";
export const ONLINE_ORDERS_HREF = "/admin/orders/fulfilment";

export const OPEN_FULFILMENT_STAGES = ["ready_to_pick", "picking", "packed"] as const;
export const FULFILMENT_STAGES = [...OPEN_FULFILMENT_STAGES, "dispatched", "delivered"] as const;
export type FulfilmentStage = (typeof FULFILMENT_STAGES)[number];

export const fulfilmentLabel: Record<FulfilmentStage, string> = {
  ready_to_pick: "Ready to pick",
  picking: "Picking",
  packed: "Packed",
  dispatched: "Dispatched",
  delivered: "Delivered",
};

/** Location access is checked separately for every order and queue. */
export function canFulfilOnlineOrders(actor: Actor): boolean {
  if (isOwnerAdmin(actor.role)) return can(actor, "orders.edit");
  return actor.role.builtIn === true && actor.role.slug === "godown-staff" &&
    can(actor, "inventory.view") && can(actor, "transfers.dispatch");
}

export interface FulfilmentRow {
  id: string;
  number: string;
  createdAt: string;
  title: string;
  designs: number;
  pieces: number;
  stage: FulfilmentStage;
  cancelled: boolean;
}

export interface FulfilmentQueue {
  total: number;
  rows: FulfilmentRow[];
}

export interface FulfilmentProgress {
  stage: FulfilmentStage;
  scannedCodes: string[];
  packedAt: string | null;
  packedBy: string | null;
  shipment: {
    courier: string;
    tracking: string;
    notes: string;
    dispatchedAt: string;
    dispatchedBy: string;
  } | null;
  deliveredAt: string | null;
  deliveredBy: string | null;
}

export interface FulfilmentOrder {
  id: string;
  number: string;
  createdAt: string;
  location: string;
  cancelled: boolean;
  customer: { name: string; phone: string; address: string; city: string; state: string; postalCode: string };
  payment: string;
  total: number;
  test: boolean;
  lines: {
    productId: string;
    title: string;
    sku: string;
    photoId: string | null;
    quantity: number;
    pieces: { code: string; bin: string | null; availableForPacking: boolean }[];
  }[];
  progress: FulfilmentProgress;
}
