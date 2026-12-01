export const ACTIONS = ["view", "create", "edit", "delete", "approve", "export"] as const;
export type Action = (typeof ACTIONS)[number];

export const TRANSFER_ACTIONS = {
  view: "View transfers",
  create: "Request stock",
  approve: "Approve and reject requests",
  direct: "Create direct transfers",
  dispatch: "Scan and dispatch stock",
  receive: "Receive stock",
  receive_web: "Receive WEB stock only",
  resolve: "Review transfer discrepancies",
  cancel: "Cancel transfers",
  export: "Export transfers",
} as const;
export type TransferPermission = `transfers.${keyof typeof TRANSFER_ACTIONS}`;

/** Configuration modules for Owner / Admin and delegated Setup Admin. */
export const SYSTEM_MODULES = {
  "system.roles": "Roles & permissions",
  "system.users": "Users",
  "system.locations": "Stores & godowns",
  "system.numbering": "SKU & numbering",
} as const;

/** Business modules. Setup-only roles cannot use these. */
export const DATA_MODULES = {
  dashboard: "Dashboard & metrics",
  vendors: "Vendors",
  payables: "Vendor bills & payments",
  products: "Products & SKUs",
  inventory: "Inventory",
  counts: "Stock counts & adjustments",
  transfers: "Stock requests & transfers",
  sales: "Billing & invoices",
  orders: "Online & Instagram orders",
  offers: "Offers",
  customers: "Customers",
  reports: "Reports",
  staff: "Staff & attendance",
  incentives: "Incentives",
  audit: "Audit log",
  taxes: "GST & invoice settings",
  catalog: "Website catalog (photos, copy, SEO, publishing)",
} as const;

export type SystemModule = keyof typeof SYSTEM_MODULES;
export type DataModule = keyof typeof DATA_MODULES;
export type Module = SystemModule | DataModule;
export type Permission = `${Module}.${Action}` | TransferPermission;

export const ALL_MODULES: Module[] = [
  ...(Object.keys(SYSTEM_MODULES) as SystemModule[]),
  ...(Object.keys(DATA_MODULES) as DataModule[]),
];

export const MODULE_LABELS: Record<Module, string> = { ...SYSTEM_MODULES, ...DATA_MODULES };

export function isSystemModule(module: string): module is SystemModule {
  return module in SYSTEM_MODULES;
}

export function splitPermission(permission: string): { module: string; action: string } | null {
  const idx = permission.lastIndexOf(".");
  if (idx <= 0) return null;
  return { module: permission.slice(0, idx), action: permission.slice(idx + 1) };
}

export function isValidPermission(permission: string): permission is Permission {
  const parts = splitPermission(permission);
  if (!parts) return false;
  return (ALL_MODULES as string[]).includes(parts.module) && (
    (ACTIONS as readonly string[]).includes(parts.action) ||
    (parts.module === "transfers" && Object.hasOwn(TRANSFER_ACTIONS, parts.action))
  );
}

export function permissionsFor(modules: readonly Module[], actions: readonly Action[] = ACTIONS): Permission[] {
  return modules.flatMap((m) => actions.map((a) => `${m}.${a}` as Permission));
}

export interface RoleLike {
  readonly slug?: string;
  readonly builtIn?: boolean;
  readonly permissions: readonly string[];
  readonly isSystem: boolean;
  readonly confidential: boolean;
  readonly allLocations: boolean;
}

export function isOwnerAdmin(role: Pick<RoleLike, "slug" | "builtIn">): boolean {
  return role.slug === "owner" && role.builtIn === true;
}

/** Interpret stored grants from before transfer operations had individual permissions. */
export function effectivePermissions(role: Pick<RoleLike, "slug" | "builtIn" | "permissions">): readonly string[] {
  if (!role.permissions.includes("transfers.edit")) return role.permissions;
  const permissions = new Set(role.permissions);
  permissions.delete("transfers.edit");
  if (role.builtIn && role.slug === "manager-head") {
    permissions.delete("transfers.create");
  } else {
    permissions.add("transfers.receive").add("transfers.cancel");
    if (role.builtIn && role.slug === "manager") permissions.delete("transfers.approve");
    else {
      permissions.add("transfers.dispatch");
      if (permissions.has("transfers.create")) permissions.add("transfers.direct");
      if (role.builtIn && role.slug === "godown-staff") permissions.delete("transfers.create");
    }
  }
  if (permissions.has("counts.approve") && !(role.builtIn && role.slug === "manager")) permissions.add("transfers.resolve");
  return [...permissions];
}

export function hasPermission(role: RoleLike | null | undefined, permission: Permission): boolean {
  if (!role) return false;
  const parts = splitPermission(permission);
  if (!parts) return false;
  if (role.slug === "vendor") return false;
  if (role.isSystem && !isSystemModule(parts.module)) return false;
  if (!role.isSystem && isSystemModule(parts.module) && !isOwnerAdmin(role)) return false;
  if (parts.module === "payables" && !role.confidential) return false;
  return (parts.module === "transfers" ? effectivePermissions(role) : role.permissions).includes(permission);
}

/** Removes permissions a role is not allowed to hold (invalid, or wrong side of the system/data split). */
export function sanitizePermissions(permissions: readonly string[], isSystem: boolean): Permission[] {
  const unique = Array.from(new Set(permissions));
  return unique.filter((p): p is Permission => {
    if (!isValidPermission(p)) return false;
    const { module } = splitPermission(p)!;
    return isSystem ? isSystemModule(module) : !isSystemModule(module);
  });
}
