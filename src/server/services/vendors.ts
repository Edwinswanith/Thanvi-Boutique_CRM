import type { ClientSession } from "mongoose";
import { z } from "zod";
import { AppError } from "@/lib/api";
import { normalizeVendorPhone, objectId, vendorCreateSchema, type VendorCreate } from "@/lib/validation/inventory";
import { Vendor } from "@/models/Vendor";
import { can, type Actor } from "@/server/actor";
import { writeAudit } from "./audit";
import { myLocations } from "./myLocations";
import { nextCode } from "./numberSeries";

export interface VendorView {
  id: string;
  code: string;
  name: string;
  contactName: string;
  phone: string;
  email: string;
  gstin: string;
  address: string;
  active: boolean;
}

export type VendorOption = Pick<VendorView, "id" | "code" | "name">;
type VendorMatchReason = "Business name" | "Similar business name" | "Mobile number" | "Email address" | "GSTIN";

interface VendorMatch extends VendorOption {
  active: boolean;
  reasons: VendorMatchReason[];
}

export type VendorRegistrationResult =
  | { status: "created"; vendor: VendorView }
  | { status: "review"; matches: VendorMatch[]; canCreateSeparate: boolean };

type VendorLean = Omit<VendorView, "id"> & { _id: unknown };

const toView = (v: VendorLean): VendorView => ({
  id: String(v._id),
  code: v.code,
  name: v.name,
  contactName: v.contactName ?? "",
  phone: v.phone ?? "",
  email: v.email ?? "",
  gstin: v.gstin ?? "",
  address: v.address ?? "",
  active: v.active,
});

export async function listVendors(): Promise<VendorView[]> {
  const docs = await Vendor.find().sort({ name: 1 }).lean<VendorLean[]>();
  return docs.map(toView);
}

const registrationSchema = vendorCreateSchema.extend({ reviewedVendorIds: z.array(objectId).default([]) });

class VendorMatchError extends AppError {
  readonly canCreateSeparate: boolean;

  constructor(readonly matches: VendorMatch[]) {
    const sameGstin = matches.some(({ reasons }) => reasons.includes("GSTIN"));
    super(sameGstin ? "A vendor with this GSTIN already exists." : "Review the matching vendors before creating a new record.", 409);
    this.canCreateSeparate = !sameGstin;
  }
}

async function assertCanRegisterVendor(actor: Actor) {
  if (can(actor, "vendors.create")) {
    if (can(actor, "vendors.view")) return;
    if (can(actor, "inventory.create") && (await myLocations(actor, ["godown"])).some((location) => location.acceptsVendorStock)) return;
  }
  throw new AppError("Vendor registration requires vendor management access or assignment to a receiving godown.", 403);
}

function comparableName(value: string): string {
  return value.normalize("NFKC").toLowerCase().replace(/[\p{P}\p{Z}\s]+/gu, " ").trim();
}

async function findMatches(data: VendorCreate, session: ClientSession): Promise<VendorMatch[]> {
  const name = comparableName(data.name);
  const vendors = await Vendor.find().select("code name active phone email gstin").sort({ name: 1 }).session(session).lean();
  const matches: VendorMatch[] = [];
  for (const vendor of vendors) {
    const reasons: VendorMatchReason[] = [];
    const existingName = comparableName(vendor.name);
    if (name && name === existingName) reasons.push("Business name");
    else if (name.length >= 5 && existingName.length >= 5 && (name.startsWith(`${existingName} `) || existingName.startsWith(`${name} `))) reasons.push("Similar business name");
    if (data.phone && normalizeVendorPhone(vendor.phone ?? "") === data.phone) reasons.push("Mobile number");
    if (data.email && vendor.email?.trim().toLowerCase() === data.email) reasons.push("Email address");
    if (data.gstin && vendor.gstin?.trim().toUpperCase() === data.gstin) reasons.push("GSTIN");
    if (reasons.length) matches.push({ id: String(vendor._id), code: vendor.code, name: vendor.name, active: vendor.active !== false, reasons });
  }
  return matches;
}

function saveVendor(actor: Actor, data: VendorCreate, reviewedVendorIds: readonly string[] = []): Promise<VendorView> {
  const reviewed = new Set(reviewedVendorIds);
  return Vendor.db.transaction(async (session) => {
    // The series write serializes concurrent registrations before we check for matches.
    // A match rolls back the number, together with any other writes in the transaction.
    const code = await nextCode("vendor", session);
    const matches = await findMatches(data, session);
    if (matches.some((match) => match.reasons.includes("GSTIN") || !reviewed.has(match.id))) throw new VendorMatchError(matches);
    const [doc] = await Vendor.create([{ ...data, code }], { session });
    const view = toView(doc.toObject() as VendorLean);
    await writeAudit(actor, { action: "vendor.create", entity: "vendor", entityId: view.id, reference: code, after: view }, session);
    return view;
  });
}

export async function createVendor(actor: Actor, input: unknown): Promise<VendorView> {
  await assertCanRegisterVendor(actor);
  return saveVendor(actor, vendorCreateSchema.parse(input));
}

export async function registerVendor(actor: Actor, input: unknown): Promise<VendorRegistrationResult> {
  await assertCanRegisterVendor(actor);
  const { reviewedVendorIds, ...data } = registrationSchema.parse(input);
  try {
    return { status: "created", vendor: await saveVendor(actor, data, reviewedVendorIds) };
  } catch (error) {
    if (error instanceof VendorMatchError) return { status: "review", matches: error.matches, canCreateSeparate: error.canCreateSeparate };
    throw error;
  }
}
