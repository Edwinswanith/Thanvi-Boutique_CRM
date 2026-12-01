import { Types } from "mongoose";
import { AppError } from "@/lib/api";
import { isOwnerAdmin } from "@/lib/rbac/permissions";
import { userCreateSchema, userUpdateSchema } from "@/lib/validation/schemas";
import { Location } from "@/models/Location";
import { Role } from "@/models/Role";
import { User } from "@/models/User";
import { Vendor } from "@/models/Vendor";
import type { Actor } from "@/server/actor";
import { hashPassword } from "@/server/auth/password";
import { writeAudit } from "./audit";

export interface UserView {
  id: string;
  name: string;
  email: string;
  phone: string;
  roleId: string;
  roleName: string;
  locationIds: string[];
  vendorId?: string | null;
  active: boolean;
  lastLoginAt: string | null;
}

interface UserLean {
  _id: Types.ObjectId;
  name: string;
  email: string;
  phone?: string | null;
  roleId: Types.ObjectId | { _id: Types.ObjectId; name: string };
  locationIds: Types.ObjectId[];
  vendorId?: Types.ObjectId | null;
  active: boolean;
  lastLoginAt?: Date | null;
}

function toView(doc: UserLean, includeVendor: boolean): UserView {
  const role = doc.roleId as { _id?: Types.ObjectId; name?: string };
  const populated = role && typeof role === "object" && "name" in role;
  return {
    id: String(doc._id),
    name: doc.name,
    email: doc.email,
    phone: doc.phone ?? "",
    roleId: populated ? String(role._id) : String(doc.roleId),
    roleName: populated ? (role.name ?? "") : "",
    locationIds: doc.locationIds.map(String),
    ...(includeVendor ? { vendorId: doc.vendorId ? String(doc.vendorId) : null } : {}),
    active: doc.active,
    lastLoginAt: doc.lastLoginAt ? doc.lastLoginAt.toISOString() : null,
  };
}

export async function listUsers(actor?: Actor): Promise<UserView[]> {
  const docs = await User.find().sort({ name: 1 }).populate("roleId", "name").lean<UserLean[]>();
  return docs.map((doc) => toView(doc, Boolean(actor && isOwnerAdmin(actor.role))));
}

async function assertRefsExist(roleId?: string, locationIds?: readonly string[]): Promise<void> {
  if (roleId && !(await Role.exists({ _id: roleId }))) throw new AppError("Selected role does not exist", 422);
  if (locationIds?.length) {
    const found = await Location.countDocuments({ _id: { $in: locationIds } });
    if (found !== new Set(locationIds).size) throw new AppError("One or more selected locations do not exist", 422);
  }
}

async function assertAssignableRole(actor: Actor, roleId: string) {
  if (isOwnerAdmin(actor.role)) return;
  const role = await Role.findById(roleId).select("slug builtIn isSystem confidential").lean();
  if (role && (role.isSystem || role.confidential || isOwnerAdmin(role))) {
    throw new AppError("Owner / Admin manages this account or role", 403);
  }
}

async function assertSupplierAssignment(actor: Actor, roleId: string, vendorId?: string | null) {
  if (vendorId === undefined) return;
  if (!isOwnerAdmin(actor.role)) throw new AppError("Owner / Admin manages supplier assignments", 403);
  if (vendorId === null) return;
  if (!(await Role.exists({ _id: roleId, slug: "vendor", builtIn: true }))) {
    throw new AppError("Choose the Vendor role to assign a supplier", 422);
  }
  if (!(await Vendor.exists({ _id: vendorId, active: true }))) {
    throw new AppError("Choose an active supplier", 422);
  }
}

function userViewFor(actor: Actor, user: UserView): UserView {
  if (isOwnerAdmin(actor.role)) return user;
  const view = { ...user };
  delete view.vendorId;
  return view;
}

export async function createUser(actor: Actor, input: unknown): Promise<UserView> {
  const { password, ...data } = userCreateSchema.parse(input);
  await assertRefsExist(data.roleId, data.locationIds);
  await assertAssignableRole(actor, data.roleId);
  await assertSupplierAssignment(actor, data.roleId, data.vendorId);
  const doc = await User.create({ ...data, passwordHash: await hashPassword(password) });
  const view = await getUserView(String(doc._id));
  await writeAudit(actor, { action: "user.create", entity: "user", entityId: view.id, after: view });
  return userViewFor(actor, view);
}

export async function updateUser(actor: Actor, id: string, input: unknown): Promise<UserView> {
  const { password, ...data } = userUpdateSchema.parse(input);
  const before = await getUserView(id);
  if (before.vendorId && !isOwnerAdmin(actor.role)) throw new AppError("Owner / Admin manages linked supplier accounts", 403);
  const isSelf = id === actor.id;
  if (isSelf && data.roleId && data.roleId !== before.roleId) throw new AppError("You cannot change your own role", 403);
  if (isSelf && data.active === false) throw new AppError("You cannot deactivate your own account", 403);
  await assertRefsExist(data.roleId, data.locationIds);
  if (!isSelf) await assertAssignableRole(actor, before.roleId);
  if (data.roleId && data.roleId !== before.roleId) await assertAssignableRole(actor, data.roleId);
  await assertSupplierAssignment(actor, data.roleId ?? before.roleId, data.vendorId);

  const patch = {
    ...data,
    ...(data.roleId && data.roleId !== before.roleId && data.vendorId === undefined ? { vendorId: null } : {}),
    ...(password ? { passwordHash: await hashPassword(password) } : {}),
  };
  const result = await User.updateOne({ _id: id, roleId: before.roleId, vendorId: before.vendorId ?? null }, { $set: patch });
  if (!result.matchedCount) throw new AppError("The account changed. Reload and try again.", 409);
  const after = await getUserView(id);
  await writeAudit(actor, {
    action: password ? "user.update+password" : "user.update",
    entity: "user",
    entityId: id,
    before,
    after,
  });
  return userViewFor(actor, after);
}

export async function deactivateUser(actor: Actor, id: string): Promise<UserView> {
  return updateUser(actor, id, { active: false });
}

async function getUserView(id: string): Promise<UserView> {
  if (!Types.ObjectId.isValid(id)) throw new AppError("User not found", 404);
  const doc = await User.findById(id).populate("roleId", "name").lean<UserLean>();
  if (!doc) throw new AppError("User not found", 404);
  return toView(doc, true);
}
