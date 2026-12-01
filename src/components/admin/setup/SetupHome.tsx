import Link from "next/link";
import { PageHeader } from "@/components/admin/PageHeader";
import type { NavItem } from "@/components/admin/nav";
import { setupChecks, setupSummary, type CheckState, type SetupHomeData } from "@/lib/setupHome";

const MARK: Record<CheckState, { sign: string; style: string }> = {
  ok: { sign: "✓", style: "bg-leaf-wash text-leaf" },
  gap: { sign: "!", style: "bg-gold-wash text-gold" },
  blocking: { sign: "!", style: "bg-madder-wash text-madder" },
  info: { sign: "i", style: "bg-ink/5 text-ink-soft" },
};
const TYPE = { godown: "Godown", store: "Shop", online: "Website" } as const;

function Ring({ passed, total, blocking }: { passed: number; total: number; blocking: boolean }) {
  const r = 50, c = 2 * Math.PI * r, frac = total ? passed / total : 1;
  const colour = blocking ? "var(--madder)" : frac === 1 ? "var(--leaf)" : "var(--gold-bright)";
  return (
    <svg viewBox="0 0 120 120" className="mx-auto block size-28" role="img" aria-label={`${passed} of ${total} checks passed`}>
      <circle cx="60" cy="60" r={r} fill="none" stroke="var(--line)" strokeWidth="12" />
      <circle cx="60" cy="60" r={r} fill="none" stroke={colour} strokeWidth="12" strokeLinecap="round" strokeDasharray={`${c * frac} ${c}`} transform="rotate(-90 60 60)" />
      <text x="60" y="66" textAnchor="middle" fontSize="22" fontWeight="600" fill="var(--ink)" className="code">{passed}/{total}</text>
    </svg>
  );
}

function Panel({ title, href, note, children }: { title: string; href: string; note?: string; children: React.ReactNode }) {
  const id = "setup-" + title.toLowerCase().replace(/\s+/g, "-");
  return (
    <section aria-labelledby={id} className="panel overflow-hidden">
      <div className="flex flex-wrap items-baseline justify-between gap-2 px-5 pt-4 pb-2">
        <h2 id={id} className="display text-xl">{title}</h2>
        <Link href={href} className="text-sm font-semibold underline underline-offset-4">Manage</Link>
        {note && <p className="w-full text-xs text-ink-soft">{note}</p>}
      </div>
      <ul className="divide-y divide-line border-t border-line text-sm">{children}</ul>
    </section>
  );
}

/** The Setup Admin's Home: is the setup complete and safe, and what needs fixing. */
export function SetupHome({ data, tabs }: { data: SetupHomeData; tabs: NavItem[] }) {
  const checks = setupChecks(data);
  const summary = setupSummary(checks);
  const scored = checks.filter((check) => check.state !== "info");
  const passed = scored.filter((check) => check.state === "ok").length;
  const blocking = checks.some((check) => check.state === "blocking");
  const activeLocations = data.locations?.filter((location) => location.active).length ?? 0;
  return (
    <>
      <PageHeader title="Configuration desk" description={`${summary.lead}${summary.rest.startsWith(",") ? "" : " "}${summary.rest}`} actions={tabs.length ? (
        <nav aria-label="Setup shortcuts" className="flex flex-wrap gap-2">
          {tabs.map((tab, index) => <Link key={tab.href} href={tab.href} className={`btn ${index === 0 ? "btn-primary" : "btn-ghost"}`}>{tab.label}</Link>)}
        </nav>
      ) : undefined} />

      {checks.length > 0 && (
        <div className="mb-6 grid items-start gap-5 lg:grid-cols-[minmax(0,1.7fr)_minmax(16rem,1fr)]">
          <section aria-labelledby="setup-check" className="panel overflow-hidden">
            <div className="px-5 pt-4 pb-2">
              <h2 id="setup-check" className="display text-xl">Setup check</h2>
              <p className="text-xs text-ink-soft">Each rule the daily work depends on. Fix the flagged ones; ticked ones need nothing.</p>
            </div>
            <ul className="divide-y divide-line border-t border-line">
              {checks.map((check) => (
                <li key={check.key} className="grid grid-cols-[1.75rem_minmax(0,1fr)] gap-x-3 gap-y-0.5 px-5 py-3 sm:grid-cols-[1.75rem_minmax(0,1fr)_auto]" data-state={check.state}>
                  <span className={`grid size-6 place-items-center rounded-full text-xs font-bold ${MARK[check.state].style}`} aria-hidden="true">{MARK[check.state].sign}</span>
                  <b className={`font-semibold ${check.state === "ok" ? "font-normal text-ink-soft" : ""}`}>{check.title}</b>
                  {check.state !== "ok" && (
                    <Link href={check.href} className="col-start-2 text-sm font-semibold underline underline-offset-4 sm:col-start-3 sm:row-span-2 sm:row-start-1 sm:self-center">
                      {check.state === "info" ? "View" : "Fix"}<span className="sr-only">: {check.title}</span>
                    </Link>
                  )}
                  {check.detail && <p className="col-start-2 text-sm text-ink-soft">{check.detail}</p>}
                </li>
              ))}
            </ul>
          </section>
          <section aria-label="How setup stands" className="panel p-5 text-center text-sm text-ink-soft">
            <Ring passed={passed} total={scored.length} blocking={blocking} />
            <p className="mt-2"><b className="text-ink">{passed} of {scored.length}</b> checks passed</p>
            <hr className="my-3 border-line" />
            {data.locations && <p><b className="text-ink">{activeLocations}</b> active locations</p>}
            {data.people && <p><b className="text-ink">{data.people.active}</b> active accounts · <b className="text-ink">{data.people.switchedOff}</b> switched off</p>}
            <p className="mt-2 text-xs">Counts only. This role never sees stock, sales or money.</p>
          </section>
        </div>
      )}

      <div className="grid items-start gap-5 lg:grid-cols-3">
        {data.locations && (
          <Panel title="Locations" href="/admin/settings/stores">
            {data.locations.map((location) => (
              <li key={location.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 px-5 py-2.5">
                <span>{location.name} <span className="ml-1 rounded bg-ink/5 px-1.5 py-0.5 text-xs text-ink-soft">{TYPE[location.type]}</span></span>
                <span className={`rounded px-2 py-0.5 text-xs font-semibold ${location.active ? "bg-leaf-wash text-leaf" : "bg-ink/5 text-ink-soft"}`}>{location.active ? "Active" : "Switched off"}</span>
                <span className="col-span-2 text-xs text-ink-soft">
                  {location.active ? `${location.staff} ${location.staff === 1 ? "person" : "people"} assigned` : "Kept for its history"}
                  {location.receivesVendorStock && " · Receives vendor stock"}
                  {location.active && location.type === "store" && !location.hasGstin && " · No own GSTIN"}
                </span>
              </li>
            ))}
          </Panel>
        )}
        {data.people && (
          <Panel title="People" href="/admin/settings/users">
            {data.people.byRole.map((role) => (
              <li key={role.name} className="flex justify-between gap-3 px-5 py-2.5"><span>{role.name}</span><b className="code">{role.count}</b></li>
            ))}
            <li className="flex justify-between gap-3 px-5 py-2.5"><span>No location yet</span>
              <span className={`rounded px-2 py-0.5 text-xs font-semibold ${data.people.noLocation ? "bg-gold-wash text-ink" : "bg-leaf-wash text-leaf"}`}>{data.people.noLocation}</span></li>
            <li className="flex justify-between gap-3 px-5 py-2.5"><span>Never signed in</span>
              <span className={`rounded px-2 py-0.5 text-xs font-semibold ${data.people.neverSignedIn ? "bg-gold-wash text-ink" : "bg-leaf-wash text-leaf"}`}>{data.people.neverSignedIn}</span></li>
          </Panel>
        )}
        {data.numbers && (
          <Panel title="Next numbers" href="/admin/settings/numbering" note="The next code each series will issue.">
            {data.numbers.map((series) => (
              <li key={series.key} className="flex items-center justify-between gap-3 px-5 py-2.5">
                <span>{series.label}</span><span className="code rounded bg-ink px-2 py-0.5 text-xs font-semibold text-gold-bright">{series.next}</span>
              </li>
            ))}
          </Panel>
        )}
      </div>
    </>
  );
}
