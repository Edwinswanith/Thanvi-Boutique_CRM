import { can, type Actor } from "@/server/actor";
import { assertLocation } from "@/server/scope";
import { dashboardStock } from "./stock";
import { listTransferTasks } from "./transferQueues";

export async function getDashboardActivity(actor: Actor, locationId?: string) {
  if (locationId) assertLocation(actor, locationId);
  const [tasks, stock] = await Promise.all([
    can(actor, "transfers.view") ? listTransferTasks(actor, locationId) : null,
    can(actor, "inventory.view") && actor.role.slug !== "salesperson" ? dashboardStock(actor, locationId) : null,
  ]);
  return { tasks, stock };
}

export type DashboardActivity = Awaited<ReturnType<typeof getDashboardActivity>>;
