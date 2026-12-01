import type { Metadata } from "next";
import { Forbidden, PageHeader } from "@/components/admin/PageHeader";
import { VendorUnassigned } from "@/components/admin/vendor/VendorWorkspace";
import { pageActor } from "@/server/page";
import { getVendorProfile } from "@/server/services/vendorPortal";

export const metadata: Metadata = { title: "My profile" };

export default async function VendorProfilePage() {
  const { actor } = await pageActor();
  if (actor.role.slug !== "vendor") return <Forbidden />;
  const profile = await getVendorProfile(actor);
  if (!profile) return <VendorUnassigned title="My profile" />;
  const details = [
    ["Supplier code", profile.code], ["Contact name", profile.contactName],
    ["Supplier email", profile.email], ["Phone", profile.phone], ["GSTIN", profile.gstin], ["Address", profile.address],
    ["Account name", profile.account.name], ["Sign-in email", profile.account.email],
  ];
  return (
    <>
      <PageHeader title="My profile" description={profile.name} />
      <dl aria-label="Supplier profile" className="panel grid max-w-3xl gap-x-6 gap-y-5 p-5 sm:grid-cols-2">
        {details.filter(([, value]) => value).map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-xs text-ink-soft">{label}</dt>
            <dd className="mt-0.5 whitespace-pre-wrap break-words text-sm font-semibold">{value}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}
