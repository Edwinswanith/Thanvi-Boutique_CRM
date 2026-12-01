import type { SetupHomeData } from "@/lib/setupHome";
import { Location } from "@/models/Location";
import { Role } from "@/models/Role";
import { User } from "@/models/User";
import { can, type Actor } from "@/server/actor";
import { acceptsVendorStock } from "./myLocations";
import { listSeries } from "./numberSeries";
import { hasWebReceiver } from "./transferQueues";
import { WEB_RECEIPT_LOCATION } from "./transferReceiving";

/**
 * Read-only Setup Admin Home: locations, accounts and numbering only. Each
 * section follows its own system permission; nothing here reads stock, sales
 * or money, so the data-blind rule for system roles holds.
 */
export async function getSetupHome(actor: Actor): Promise<SetupHomeData> {
  const canLocations = can(actor, "system.locations.view");
  const canUsers = can(actor, "system.users.view");
  const [locations, users, roles, series] = await Promise.all([
    canLocations ? Location.find({}).select("code name type active gstin acceptsVendorStock").sort({ active: -1, type: 1, code: 1 }).lean() : null,
    canUsers ? User.find({}).select("roleId locationIds active lastLoginAt").lean() : null,
    canUsers ? Role.find({}).select("name slug isSystem allLocations").lean() : null,
    can(actor, "system.numbering.view") ? listSeries() : null,
  ]);
  const roleOf = new Map((roles ?? []).map((role) => [String(role._id), role]));
  const staff = (users ?? []).filter((user) => user.active && !roleOf.get(String(user.roleId))?.isSystem);
  const assigned = new Map<string, number>();
  for (const user of staff) for (const id of user.locationIds ?? []) assigned.set(String(id), (assigned.get(String(id)) ?? 0) + 1);

  let people: SetupHomeData["people"] = null;
  if (users && roles) {
    const counts = new Map<string, number>();
    for (const user of users.filter((entry) => entry.active)) {
      const name = roleOf.get(String(user.roleId))?.name ?? "Unknown role";
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    const web = await Location.findOne({ ...WEB_RECEIPT_LOCATION, active: true }).select("_id").lean();
    people = {
      byRole: roles.filter((role) => counts.has(role.name)).map((role) => ({ name: role.name, count: counts.get(role.name) ?? 0 })),
      active: users.filter((user) => user.active).length,
      switchedOff: users.filter((user) => !user.active).length,
      // A location-scoped staff account (not system, not vendor, not all-locations) with no location sees nothing.
      noLocation: staff.filter((user) => {
        const role = roleOf.get(String(user.roleId));
        return role && !role.allLocations && role.slug !== "vendor" && !(user.locationIds ?? []).length;
      }).length,
      neverSignedIn: users.filter((user) => user.active && !user.lastLoginAt).length,
      webReceiver: web ? await hasWebReceiver(String(web._id)) : null,
    };
  }

  return {
    locations: locations?.map((location) => ({
      id: String(location._id), code: location.code, name: location.name, type: location.type, active: location.active,
      receivesVendorStock: acceptsVendorStock(location), hasGstin: Boolean(location.gstin?.trim()),
      staff: assigned.get(String(location._id)) ?? 0,
    })) ?? null,
    people,
    numbers: series?.map((entry) => ({ key: entry.key, label: entry.label, next: entry.preview })) ?? null,
  };
}
