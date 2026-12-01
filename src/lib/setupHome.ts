/**
 * Setup Admin Home: shapes and the setup checks, shared by the service and the
 * page (no Mongoose imports). Setup data only: never stock, sales or money.
 */
export interface SetupLocation {
  id: string;
  code: string;
  name: string;
  type: "godown" | "store" | "online";
  active: boolean;
  receivesVendorStock: boolean;
  hasGstin: boolean;
  /** Active, non-system accounts with this location assigned. */
  staff: number;
}

export interface SetupHomeData {
  locations: SetupLocation[] | null;
  people: {
    byRole: { name: string; count: number }[];
    active: number;
    switchedOff: number;
    noLocation: number;
    neverSignedIn: number;
    /** E-Commerce stock can be received by someone (null when there is no active E-Commerce location). */
    webReceiver: boolean | null;
  } | null;
  numbers: { key: string; label: string; next: string }[] | null;
}

export type CheckState = "ok" | "gap" | "blocking" | "info";

export interface SetupCheck {
  key: string;
  state: CheckState;
  title: string;
  detail: string;
  href: string;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const names = (list: SetupLocation[]) => list.map((location) => location.name).join(", ");

/** Each rule the daily work depends on, ticked or flagged. Only sections the role can see are checked. */
export function setupChecks(home: SetupHomeData): SetupCheck[] {
  const checks: SetupCheck[] = [];
  const active = (home.locations ?? []).filter((location) => location.active);
  if (home.locations) {
    const receivers = active.filter((location) => location.type === "godown" && location.receivesVendorStock);
    checks.push(receivers.length
      ? { key: "receiver", state: "ok", title: `${names(receivers)} ${receivers.length === 1 ? "receives" : "receive"} vendor stock`, detail: "", href: "/admin/settings/stores" }
      : { key: "receiver", state: "blocking", title: "No godown receives vendor stock", detail: "Without one, nobody can receive deliveries.", href: "/admin/settings/stores" });
  }
  if (home.locations && home.people) {
    const unstaffed = active.filter((location) => location.type === "store" && location.staff === 0);
    checks.push(unstaffed.length
      ? { key: "staffed", state: "blocking", title: `${names(unstaffed)} ${unstaffed.length === 1 ? "has" : "have"} nobody assigned`, detail: "A shop with no staff cannot bill or receive stock.", href: "/admin/settings/users" }
      : { key: "staffed", state: "ok", title: "Every active shop has staff assigned", detail: "", href: "/admin/settings/users" });
  }
  if (home.people) {
    const people = home.people;
    if (people.webReceiver !== null) {
      checks.push(people.webReceiver
        ? { key: "web", state: "ok", title: "Someone can receive E-Commerce stock", detail: "", href: "/admin/settings/roles" }
        : { key: "web", state: "gap", title: "Nobody can receive E-Commerce stock", detail: "Give a receiving role access to E-Commerce, or assign a person to it.", href: "/admin/settings/roles" });
    }
    checks.push(people.noLocation
      ? { key: "noLocation", state: "gap", title: `${plural(people.noLocation, "staff account")} with no location`, detail: "They sign in to an empty CRM until a location is assigned.", href: "/admin/settings/users" }
      : { key: "noLocation", state: "ok", title: "Every staff account has a location", detail: "", href: "/admin/settings/users" });
    checks.push(people.neverSignedIn
      ? { key: "signIn", state: "gap", title: `${plural(people.neverSignedIn, "account")} never signed in`, detail: "Hand over the logins, or switch off accounts nobody uses.", href: "/admin/settings/users" }
      : { key: "signIn", state: "ok", title: "Every active account has signed in", detail: "", href: "/admin/settings/users" });
  }
  const noGstin = active.filter((location) => location.type === "store" && !location.hasGstin);
  if (noGstin.length) {
    checks.push({
      key: "gstin", state: "info", title: `${names(noGstin)} ${noGstin.length === 1 ? "has" : "have"} no GSTIN of its own`,
      detail: "Its invoices use the business GSTIN from GST settings. Add one only if the shop is registered separately.", href: "/admin/settings/stores",
    });
  }
  return checks;
}

export function setupSummary(checks: SetupCheck[]): { lead: string; rest: string } {
  const flagged = checks.filter((check) => check.state === "gap" || check.state === "blocking");
  const blocking = checks.filter((check) => check.state === "blocking").length;
  if (!flagged.length) return { lead: "Setup is complete.", rest: "Nothing needs fixing." };
  return { lead: plural(flagged.length, "setup gap"), rest: (blocking ? `, ${blocking} blocking daily work.` : ".") + " Fix them from the check below." };
}
