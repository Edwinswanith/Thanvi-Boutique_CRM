import {
  ACTIONS,
  DATA_MODULES,
  SYSTEM_MODULES,
  TRANSFER_ACTIONS,
  permissionsFor,
  type Action,
  type DataModule,
  type Permission,
  type SystemModule,
  type TransferPermission,
} from "@/lib/rbac/permissions";
import type { LocationType } from "@/models/Location";

export interface RoleSeed {
  name: string;
  slug: string;
  description: string;
  permissions: Permission[];
  isSystem: boolean;
  confidential: boolean;
  allLocations: boolean;
  builtIn: true;
}

const allData = (Object.keys(DATA_MODULES) as DataModule[]).filter((module) => module !== "transfers");
const allSystem = Object.keys(SYSTEM_MODULES) as SystemModule[];
const RW: Action[] = ["view", "create", "edit"];

export const DEFAULT_ROLES: readonly RoleSeed[] = [
  {
    name: "Setup Admin",
    slug: "super-admin",
    description: "Manages locations, accounts, delegated roles and numbering.",
    permissions: permissionsFor(allSystem, ACTIONS),
    isSystem: true,
    confidential: false,
    allLocations: true,
    builtIn: true,
  },
  {
    name: "Owner / Admin",
    slug: "owner",
    description: "Manages all locations, business operations, confidential data and settings.",
    permissions: [
      ...permissionsFor(allData, ACTIONS),
      ...permissionsFor(allSystem, ACTIONS),
      ...Object.keys(TRANSFER_ACTIONS).map((action) => `transfers.${action}` as TransferPermission),
    ],
    isSystem: false,
    confidential: true,
    allLocations: true,
    builtIn: true,
  },
  {
    name: "Manager Head",
    slug: "manager-head",
    description: "Oversees all stores: stock, sales, staff and approvals.",
    permissions: [
      ...permissionsFor(["dashboard", "reports", "audit"], ["view", "export"]),
      ...permissionsFor(["inventory", "counts", "sales", "orders", "offers", "customers", "staff", "incentives"], [...RW, "approve", "export"]),
      "transfers.view", "transfers.approve", "transfers.resolve", "transfers.export",
      ...permissionsFor(["products"], ["view"]),
    ],
    isSystem: false,
    confidential: false,
    allLocations: true,
    builtIn: true,
  },
  {
    name: "Shop Manager",
    slug: "manager",
    description: "Runs one store: inventory, stock requests, staff, attendance and incentives.",
    permissions: [
      ...permissionsFor(["dashboard", "reports"], ["view"]),
      ...permissionsFor(["inventory", "counts", "sales", "orders", "customers", "staff", "incentives"], [...RW, "approve"]),
      "transfers.view", "transfers.create", "transfers.receive", "transfers.cancel",
      ...permissionsFor(["products", "offers"], ["view"]),
    ],
    isSystem: false,
    confidential: false,
    allLocations: false,
    builtIn: true,
  },
  {
    name: "Salesperson",
    slug: "salesperson",
    description: "Bills customers at their store and looks up stock.",
    permissions: [
      ...permissionsFor(["sales", "orders", "customers"], ["view", "create"]),
      ...permissionsFor(["inventory", "products", "offers"], ["view"]),
    ],
    isSystem: false,
    confidential: false,
    allLocations: false,
    builtIn: true,
  },
  {
    name: "Godown Staff",
    slug: "godown-staff",
    description: "Receives vendor stock, prints labels, dispatches and receives transfers.",
    permissions: [
      ...permissionsFor(["inventory", "counts", "products"], RW),
      "transfers.view", "transfers.direct", "transfers.dispatch", "transfers.receive", "transfers.cancel",
      ...permissionsFor(["vendors"], ["create"]),
    ],
    isSystem: false,
    confidential: false,
    allLocations: false,
    builtIn: true,
  },
  {
    name: "Content Editor",
    slug: "content-editor",
    description: "Manages the website: product photos, copy, descriptions, SEO and publishing.",
    permissions: [
      ...permissionsFor(["catalog"], [...RW, "approve"]),
      ...permissionsFor(["products"], ["view"]),
    ],
    isSystem: false,
    confidential: false,
    allLocations: true,
    builtIn: true,
  },
  {
    name: "Vendor",
    slug: "vendor",
    description: "Vendor portal: own purchase orders and deliveries only.",
    permissions: [],
    isSystem: false,
    confidential: false,
    allLocations: false,
    builtIn: true,
  },
];

export interface LocationSeed {
  code: string;
  name: string;
  type: LocationType;
  acceptsVendorStock?: boolean;
}

export const DEFAULT_LOCATIONS: readonly LocationSeed[] = [
  { code: "GD1", name: "Godown 1", type: "godown", acceptsVendorStock: true },
  { code: "GD2", name: "Godown 2", type: "godown" },
  { code: "SH1", name: "Shop 1", type: "store" },
  { code: "SH2", name: "Shop 2", type: "store" },
  { code: "SH3", name: "Shop 3", type: "store" },
  { code: "SH4", name: "Shop 4", type: "store" },
  { code: "WEB", name: "E-Commerce", type: "online" },
];

export const DEFAULT_SERIES = [
  { key: "sku", label: "Product SKU", prefix: "TB", next: 1000, padding: 4 },
  { key: "vendor", label: "Vendor ID", prefix: "XY", next: 1, padding: 1 },
  { key: "transfer", label: "Transfer reference", prefix: "TR-", next: 1, padding: 5 },
  { key: "order", label: "Online / Instagram order", prefix: "ORD-", next: 1, padding: 6 },
  { key: "receipt", label: "Goods receipt (GRN)", prefix: "GRN-", next: 1, padding: 5 },
  { key: "vendorBill", label: "Vendor bill", prefix: "VB-", next: 1, padding: 5 },
  { key: "stockCount", label: "Stock count", prefix: "SC-", next: 1, padding: 5 },
] as const;
