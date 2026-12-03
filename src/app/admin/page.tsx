import type { Metadata } from "next";
import Link from "next/link";
import { adminWorkspaces } from "@/components/admin/nav";
import { PageHeader } from "@/components/admin/PageHeader";
import { ContentEditorHome } from "@/components/admin/catalog/ContentEditorHome";
import { DashboardActivityPanel } from "@/components/admin/dashboard/DashboardActivityPanel";
import { GodownHome } from "@/components/admin/godown/GodownHome";
import { HeadHome } from "@/components/admin/head/HeadHome";
import { SetupHome } from "@/components/admin/setup/SetupHome";
import { ReceivingHome } from "@/components/admin/receiving/ReceivingHome";
import { SalesHome } from "@/components/admin/sales/SalesHome";
import { ShopHome } from "@/components/admin/shop/ShopHome";
import { VendorHome } from "@/components/admin/vendor/VendorHome";
import { formatINR } from "@/lib/money";
import { isOwnerAdmin } from "@/lib/rbac/permissions";
import { can, type Actor } from "@/server/actor";
import { pageActor } from "@/server/page";
import { dashboardSales } from "@/server/services/analytics";
import { getCatalogWorkspace } from "@/server/services/catalog";
import { getDashboardActivity } from "@/server/services/dashboardActivity";
import { getGodownHome } from "@/server/services/godownHome";
import { getHeadHome } from "@/server/services/headHome";
import { getOwnerMoney } from "@/server/services/ownerHome";
import { getReceivingHome } from "@/server/services/receivingHome";
import { getSalesHome } from "@/server/services/salesHome";
import { getSetupHome } from "@/server/services/setupHome";
import { getShopHome, shopLocation } from "@/server/services/shopHome";
import { myLocations, type LocationOption } from "@/server/services/myLocations";
import { payablesSummary } from "@/server/services/payables";
import { pendingCountReviews } from "@/server/services/stockCounts";

export const metadata: Metadata = { title: "Home" };

const desks = {
  owner: { title: "Business overview", description: "Check stock, sales and work that needs your approval." },
  "manager-head": { title: "Operations overview", description: "Review transfers, stock and sales across your locations." },
  manager: { title: "Shop desk", description: "Pick your shop to see its stock, requests and sales." },
  salesperson: { title: "Sales counter", description: "Start a bill, find a piece or open one of your invoices." },
  "content-editor": { title: "Website catalog", description: "Prepare listings, update photos and publish products." },
} as const;

type ActionLink = { href: string; label: string };

function ActionPanel({ primary, secondary }: { primary: ActionLink; secondary: ActionLink[] }) {
  return (
    <section aria-label="Quick actions" className="mb-8 flex flex-wrap items-center gap-x-6 gap-y-3 rounded-lg border border-line-strong border-l-4 border-l-gold bg-card px-5 py-4">
      <Link className="btn btn-primary" href={primary.href}>{primary.label}</Link>
      {secondary.map((action) => (
        <Link key={action.href} className="text-sm font-semibold underline decoration-line-strong underline-offset-4 hover:decoration-ink" href={action.href}>{action.label}</Link>
      ))}
    </section>
  );
}

function ScopeBar({ actor, scopeLabel, locations, selected }: { actor: Actor; scopeLabel: string; locations: LocationOption[]; selected?: LocationOption }) {
  return (
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3 text-sm text-ink-soft">
      <p><span className="font-semibold text-ink">{actor.role.name}</span> · {scopeLabel}</p>
      {locations.length > 1 && actor.role.slug !== "content-editor" && (
        <form action="/admin" className="flex items-center gap-2">
          <select aria-label="Work location" name="location" className="field" defaultValue={selected?.id ?? ""}>
            <option value="">All assigned locations</option>
            {locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}
          </select>
          <button className="btn btn-ghost">Apply</button>
        </form>
      )}
    </div>
  );
}

/** Greeting by the hour in India, where the godowns are. */
function greetingNow() {
  const hour = Number(new Intl.DateTimeFormat("en-IN", { hour: "numeric", hourCycle: "h23", timeZone: "Asia/Kolkata" }).format(new Date()));
  return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
}

async function SetupDesk({ actor }: { actor: Actor }) {
  const tabs = adminWorkspaces(actor, []).find((workspace) => workspace.label === "Settings")?.tabs ?? [];
  return <SetupHome data={await getSetupHome(actor)} tabs={tabs} />;
}

/** Home pages may use a wider column than forms and tables (see the admin layout). */
type HomeSearch = { location?: string; incomingPage?: string };

export default async function AdminHome(props: { searchParams: Promise<HomeSearch> }) {
  return <><span className="home-wide" hidden />{await HomeContent(props)}</>;
}

async function HomeContent({ searchParams }: { searchParams: Promise<HomeSearch> }) {
  const { actor } = await pageActor();
  if (actor.role.isSystem) return <SetupDesk actor={actor} />;
  if (actor.role.slug === "vendor") return <VendorHome actor={actor} />;
  if (actor.role.slug === "content-editor" && can(actor, "catalog.view")) {
    return <ContentEditorHome {...await getCatalogWorkspace(actor, (await searchParams).incomingPage)} />;
  }

  const [locations, params] = await Promise.all([myLocations(actor), searchParams]);
  const selected = locations.find((location) => location.id === params.location);
  const scopeLabel = actor.role.slug === "content-editor" ? "Website" : selected?.name ?? (locations.length > 1 ? "All assigned locations" : locations[0]?.name ?? "No location assigned");
  const locationQuery = selected ? "location=" + selected.id : "";
  const linkAt = (href: string) => locationQuery ? href + (href.includes("?") ? "&" : "?") + locationQuery : href;
  const groups = adminWorkspaces(actor, locations);
  const tabs = groups.flatMap((group) => group.tabs);
  const has = (href: string) => tabs.some((tab) => tab.href === href);
  const receiving = has("/admin/inventory/receive");
  const profile = desks[actor.role.slug as keyof typeof desks] ?? (actor.role.slug === "godown-staff"
    ? { title: receiving ? "Godown receiving" : "Godown distribution", description: receiving ? "Receive vendor stock, print labels and send pieces to the next location." : "Scan incoming pieces, then send stock to shops or WEB." }
    : { title: "Home", description: "Open a workspace to start your assigned work." });

  if (actor.role.slug === "salesperson" && has("/admin/billing") && can(actor, "sales.view")) {
    return (
      <>
        {locations.length > 1 && <ScopeBar actor={actor} scopeLabel={scopeLabel} locations={locations} selected={selected} />}
        <SalesHome initial={await getSalesHome(actor, selected?.id)} locationId={selected?.id} greeting={greetingNow()} roleName={actor.role.name} userName={actor.name}
          links={{ bill: linkAt("/admin/billing"), invoices: "/admin/billing/invoices", find: has("/admin/inventory") ? "/admin/inventory" : undefined }} />
      </>
    );
  }

  if (isOwnerAdmin(actor.role) && can(actor, "dashboard.view")) {
    const [home, money] = await Promise.all([getHeadHome(actor, selected?.id), getOwnerMoney(actor, selected?.id)]);
    return <HeadHome initial={home} money={money} roleName={actor.role.name} receiveHref={receiving ? linkAt("/admin/inventory/receive") : undefined} />;
  }

  if (actor.role.slug === "manager-head" && can(actor, "dashboard.view")) {
    return <HeadHome initial={await getHeadHome(actor, selected?.id)} roleName={actor.role.name} />;
  }

  if (actor.role.slug === "manager" && can(actor, "dashboard.view") && await shopLocation(actor, selected?.id)) {
    const home = await getShopHome(actor, selected?.id);
    return (
      <>
        {locations.length > 1 && <ScopeBar actor={actor} scopeLabel={scopeLabel} locations={locations} selected={selected} />}
        <ShopHome initial={home} locationId={selected?.id} greeting={greetingNow()} roleName={actor.role.name} links={{
          request: has("/admin/transfers") && can(actor, "transfers.create") ? linkAt("/admin/transfers?mode=request") : undefined,
          incoming: linkAt("/admin/transfers?queue=incoming"),
          requests: linkAt("/admin/transfers?queue=open"),
          inventory: linkAt("/admin/inventory"),
          bill: has("/admin/billing") && can(actor, "sales.create") ? linkAt("/admin/billing") : undefined,
          invoices: has("/admin/billing/invoices") ? "/admin/billing/invoices" : undefined,
          counts: has("/admin/inventory/counts") && can(actor, "counts.create") ? linkAt("/admin/inventory/counts") : undefined,
          location: selected?.id,
        }} />
      </>
    );
  }

  if (actor.role.slug === "godown-staff" && receiving) {
    const home = await getReceivingHome(actor, selected?.id);
    return (
      <>
        {locations.length > 1 && <ScopeBar actor={actor} scopeLabel={scopeLabel} locations={locations} selected={selected} />}
        <ReceivingHome initial={home} locationId={selected?.id} greeting={greetingNow()} roleName={actor.role.name} links={{
          receive: linkAt("/admin/inventory/receive"),
          inventory: home.location ? `/admin/inventory?location=${home.location.id}` : linkAt("/admin/inventory"),
          storage: linkAt("/admin/inventory/storage"),
          incoming: linkAt("/admin/transfers?queue=incoming"),
          sent: linkAt("/admin/transfers?queue=open"),
          send: has("/admin/transfers") && locations.length > 0 && can(actor, "transfers.direct") ? linkAt("/admin/transfers?mode=direct") : undefined,
          count: has("/admin/inventory/counts") && can(actor, "counts.create") ? linkAt("/admin/inventory/counts") : undefined,
          location: selected?.id,
        }} />
      </>
    );
  }

  if (actor.role.slug === "godown-staff" && !receiving && has("/admin/transfers")) {
    const home = await getGodownHome(actor, selected?.id);
    return (
      <>
        {locations.length > 1 && <ScopeBar actor={actor} scopeLabel={scopeLabel} locations={locations} selected={selected} />}
        <GodownHome initial={home} locationId={selected?.id} greeting={greetingNow()} roleName={actor.role.name} links={{
          incoming: linkAt("/admin/transfers?queue=incoming"),
          tasks: linkAt("/admin/transfers?queue=tasks"),
          inventory: linkAt("/admin/inventory"),
          send: locations.length > 0 && can(actor, "transfers.direct") ? linkAt("/admin/transfers?mode=direct") : undefined,
          count: has("/admin/inventory/counts") && can(actor, "counts.create") ? linkAt("/admin/inventory/counts") : undefined,
          location: selected?.id,
        }} />
      </>
    );
  }

  const [activity, sales, payables, countReviews] = await Promise.all([
    getDashboardActivity(actor, selected?.id),
    can(actor, "dashboard.view") ? dashboardSales(actor, selected?.id) : null,
    can(actor, "payables.view") ? payablesSummary(actor) : null,
    can(actor, "counts.view") && can(actor, "counts.approve") ? pendingCountReviews(actor, selected?.id) : [],
  ]);

  const actions: ActionLink[] = [];
  if (actor.role.slug === "salesperson" && has("/admin/billing")) actions.push({ href: linkAt("/admin/billing"), label: "New bill" });
  if (actor.role.slug === "manager" && has("/admin/transfers") && can(actor, "transfers.create") && (selected?.type === "store" || (!selected && locations.some((location) => location.type === "store")))) {
    actions.push({ href: linkAt("/admin/transfers?mode=request"), label: "Request stock" });
  }
  if (receiving && (actor.role.slug === "godown-staff" || isOwnerAdmin(actor.role))) actions.push({ href: linkAt("/admin/inventory/receive"), label: "Receive vendor stock" });
  if (has("/admin/transfers") && actor.role.slug === "godown-staff") {
    actions.push({ href: linkAt("/admin/transfers?queue=incoming"), label: "Incoming transfers" });
    if (locations.length > 0 && can(actor, "transfers.direct")) {
      actions.push({ href: linkAt("/admin/transfers?mode=direct"), label: "Send stock" });
    }
  }
  if (has("/admin/billing/invoices") && actor.role.slug === "salesperson") actions.push({ href: "/admin/billing/invoices", label: "My invoices" });
  if (has("/admin/inventory")) actions.push({ href: linkAt("/admin/inventory"), label: "Find item" });
  if (has("/admin/inventory/counts") && can(actor, "counts.create") && !isOwnerAdmin(actor.role)) {
    actions.push({ href: linkAt("/admin/inventory/counts"), label: "Count stock" });
  }
  if (has("/admin/transfers") && !actions.some((action) => action.href.startsWith("/admin/transfers"))) actions.push({ href: linkAt("/admin/transfers"), label: "Transfers" });
  if (has("/admin/orders")) actions.push({ href: "/admin/orders", label: "Online orders" });
  if (payables) actions.push({ href: "/admin/payables", label: "Vendor dues" });
  if (has("/admin/reports")) actions.push({ href: "/admin/reports", label: "View reports" });
  if (!actions.length) actions.push(...groups.filter((group) => group.label !== "Home").map((group) => group.tabs[0]));

  const salesMetrics = sales ? [
    { label: "Sales today", value: formatINR(sales.today) },
    { label: "Sales in 30 days", value: formatINR(sales.revenue) },
  ] : [];

  return (
    <>
      <PageHeader title={profile.title} description={profile.description} />
      <ScopeBar actor={actor} scopeLabel={scopeLabel} locations={locations} selected={selected} />
      {actions.length > 0 && <ActionPanel primary={actions[0]} secondary={actions.slice(1)} />}
      <DashboardActivityPanel initial={activity} locationId={selected?.id} salesMetrics={salesMetrics}>
        {countReviews.length > 0 && (
          <section aria-labelledby="pending-counts" className="mb-8">
            <h2 id="pending-counts" className="display mb-3 text-xl">Stock counts to review</h2>
            <div className="panel divide-y divide-line">
              {countReviews.map((count) => (
                <Link key={count.id} href={"/admin/inventory/counts/" + count.id} className="flex flex-wrap justify-between gap-2 px-5 py-3 text-sm hover:bg-gold-wash/35">
                  <span><strong>{count.reference}</strong> · {count.locationName}</span>
                  <span>{count.differences} differences</span>
                </Link>
              ))}
            </div>
          </section>
        )}
        {sales?.hasDemo && <p className="mb-2 text-xs text-ink-soft">Includes sample sales.</p>}
      </DashboardActivityPanel>
      {sales?.websiteOrders && has("/admin/orders") && (
        <section className="panel mb-6 p-5">
          <h2 className="display text-xl">Website orders</h2>
          <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-3">
            <div><dt className="text-ink-soft">Dummy payments</dt><dd className="code">{sales.websiteOrders.dummy.count}</dd></div>
            <div><dt className="text-ink-soft">Test COD pending</dt><dd className="code">{sales.websiteOrders.cod.count}</dd></div>
            <div><dt className="text-ink-soft">Paid website invoices</dt><dd className="code">{sales.websiteOrders.invoiced.count}</dd></div>
          </dl>
        </section>
      )}
      {payables && (
        <section aria-label="Supplier payments" className="panel flex flex-wrap items-center justify-between gap-3 p-5">
          <div>
            <p className="text-sm text-ink-soft">Due to vendors</p>
            <p className="display text-xl" data-testid="vendor-pending">{formatINR(payables.pending)}</p>
          </div>
          {payables.drafts > 0 && <Link href="/admin/payables?status=draft" className="text-sm underline">{payables.drafts} bills need an amount</Link>}
        </section>
      )}
    </>
  );
}
