import { describe, expect, it } from "vitest";
import {
  hasPermission,
  isValidPermission,
  permissionsFor,
  sanitizePermissions,
  splitPermission,
  type RoleLike,
} from "@/lib/rbac/permissions";
import { DEFAULT_ROLES } from "@/server/seed/defaults";

const role = (overrides: Partial<RoleLike>): RoleLike => ({
  permissions: [],
  isSystem: false,
  confidential: false,
  allLocations: false,
  ...overrides,
});

describe("permission registry", () => {
  it("splits module and action, including dotted system modules", () => {
    expect(splitPermission("system.roles.edit")).toEqual({ module: "system.roles", action: "edit" });
    expect(splitPermission("inventory.view")).toEqual({ module: "inventory", action: "view" });
    expect(splitPermission("nodot")).toBeNull();
  });

  it("validates permissions against known modules and actions", () => {
    expect(isValidPermission("inventory.view")).toBe(true);
    expect(isValidPermission("inventory.fly")).toBe(false);
    expect(isValidPermission("unknown.view")).toBe(false);
    expect(isValidPermission("transfers.dispatch")).toBe(true);
    expect(isValidPermission("sales.dispatch")).toBe(false);
  });

  it("builds module × action lists", () => {
    expect(permissionsFor(["sales"], ["view", "create"])).toEqual(["sales.view", "sales.create"]);
  });
});

describe("hasPermission", () => {
  it("grants only listed permissions", () => {
    const r = role({ permissions: ["sales.view"] });
    expect(hasPermission(r, "sales.view")).toBe(true);
    expect(hasPermission(r, "sales.create")).toBe(false);
    expect(hasPermission(null, "sales.view")).toBe(false);
  });

  it("keeps a system role data-blind even if a data permission is stored on it", () => {
    const superAdmin = role({ isSystem: true, permissions: ["system.users.view", "sales.view", "reports.view"] });
    expect(hasPermission(superAdmin, "system.users.view")).toBe(true);
    expect(hasPermission(superAdmin, "sales.view")).toBe(false);
    expect(hasPermission(superAdmin, "reports.view")).toBe(false);
  });

  it("never lets a data role use system permissions", () => {
    const owner = role({ permissions: ["system.roles.edit", "sales.view"] });
    expect(hasPermission(owner, "system.roles.edit")).toBe(false);
  });

  it("allows configuration for the built-in Owner / Admin only", () => {
    const owner = DEFAULT_ROLES.find((entry) => entry.slug === "owner")!;
    expect(hasPermission(owner, "system.roles.edit")).toBe(true);
    expect(hasPermission({ ...owner, builtIn: false }, "system.roles.edit")).toBe(false);
    expect(hasPermission({ ...owner, confidential: false }, "payables.view")).toBe(false);
  });

  it("blocks the supplier directory for the Vendor role even with an old permission", () => {
    const permissions = ["vendors.view", "vendors.create"];
    expect(hasPermission(role({ slug: "vendor", permissions }), "vendors.view")).toBe(false);
    expect(hasPermission(role({ slug: "vendor", permissions }), "vendors.create")).toBe(false);
    expect(hasPermission(role({ slug: "godown-staff", permissions }), "vendors.view")).toBe(true);
    expect(hasPermission(role({ slug: "owner", permissions }), "vendors.view")).toBe(true);
  });
});

describe("sanitizePermissions", () => {
  it("drops invalid, duplicate and wrong-side permissions", () => {
    const input = ["sales.view", "sales.view", "bogus", "system.roles.view", "inventory.fly"];
    expect(sanitizePermissions(input, false)).toEqual(["sales.view"]);
    expect(sanitizePermissions(input, true)).toEqual(["system.roles.view"]);
  });
});

describe("default roles", () => {
  it("separates transfer actions for defaults and stored role grants", () => {
    const head = DEFAULT_ROLES.find((entry) => entry.slug === "manager-head")!;
    const manager = DEFAULT_ROLES.find((entry) => entry.slug === "manager")!;
    const godown = DEFAULT_ROLES.find((entry) => entry.slug === "godown-staff")!;
    expect(hasPermission(head, "transfers.approve")).toBe(true);
    expect(hasPermission(head, "transfers.dispatch")).toBe(false);
    const oldHead = { ...head, permissions: ["transfers.view", "transfers.edit", "transfers.approve"] };
    expect(hasPermission(oldHead, "transfers.approve")).toBe(true);
    expect(hasPermission(oldHead, "transfers.dispatch")).toBe(false);
    expect(hasPermission({ ...oldHead, permissions: [...oldHead.permissions, "transfers.dispatch"] }, "transfers.dispatch")).toBe(true);
    expect(hasPermission({ ...manager, permissions: ["transfers.edit", "transfers.approve"] }, "transfers.approve")).toBe(false);
    expect(hasPermission(manager, "transfers.receive")).toBe(true);
    expect(hasPermission(godown, "transfers.dispatch")).toBe(true);
    expect(hasPermission(godown, "transfers.approve")).toBe(false);
    expect(hasPermission(role({ permissions: ["transfers.create", "transfers.edit"] }), "transfers.direct")).toBe(true);
  });

  it("gives the Super Admin no data permissions", () => {
    const sa = DEFAULT_ROLES.find((r) => r.slug === "super-admin")!;
    expect(sa.isSystem).toBe(true);
    expect(sa.permissions.every((p) => p.startsWith("system."))).toBe(true);
  });

  it("makes the Owner the only built-in role with confidential access", () => {
    const confidential = DEFAULT_ROLES.filter((r) => r.confidential).map((r) => r.slug);
    expect(confidential).toEqual(["owner"]);
  });

  it("only uses valid permissions", () => {
    for (const r of DEFAULT_ROLES) {
      expect(r.permissions.every((permission) => isValidPermission(permission) && hasPermission(r, permission))).toBe(true);
      expect(r.permissions).toHaveLength(new Set(r.permissions).size);
    }
  });
});
