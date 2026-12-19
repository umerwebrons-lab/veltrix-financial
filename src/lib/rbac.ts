// Server-side role → permission map. UI checks are cosmetic; every server action
// and route handler must call authorize() (src/lib/auth/guard.ts).

export const ROLES = [
  "owner", "finance_admin", "finance_operator", "approver", "supervisor", "department_manager", "auditor", "viewer",
] as const;
export type UserRole = (typeof ROLES)[number];

export const ROLE_LABELS: Record<UserRole, string> = {
  owner: "Super admin",
  finance_admin: "Admin",
  finance_operator: "Finance operator",
  approver: "Approver",
  supervisor: "Supervisor",
  department_manager: "Department manager",
  auditor: "Auditor",
  viewer: "Viewer",
};

export const PERMISSIONS = [
  "dashboard:read",
  "vendor:read", "vendor:write",
  "subscription:read", "subscription:write",
  "invoice:read", "invoice:write", "invoice:approve",
  "document:upload", "document:review",
  "payment:read", "payment:write", "payment:verify", "payment:reverse",
  "renewal:read", "renewal:decide",
  "approval:act",
  "budget:read", "budget:write",
  "report:read", "report:export",
  "settings:read", "settings:write",
  "team:manage",
  "ai:read", "ai:manage",
  "audit:read",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const READ_ALL: Permission[] = [
  "dashboard:read", "vendor:read", "subscription:read", "invoice:read", "payment:read",
  "renewal:read", "budget:read", "report:read",
];

/** Org-level controls reserved for the owner. */
const OWNER_ONLY: Permission[] = ["settings:write", "ai:manage"];

const ROLE_PERMISSIONS: Record<UserRole, readonly Permission[]> = {
  owner: PERMISSIONS,
  finance_admin: PERMISSIONS.filter((p) => !OWNER_ONLY.includes(p)),
  finance_operator: [
    ...READ_ALL,
    "vendor:write", "subscription:write", "invoice:write", "document:upload", "document:review",
    "payment:write", "report:export", "settings:read", "ai:read",
  ],
  approver: [...READ_ALL, "invoice:approve", "payment:verify", "renewal:decide", "approval:act", "report:export"],
  // Oversees the work: keeps subscriptions and domains up to date and signs things off, but doesn't enter invoices or payments.
  supervisor: [
    ...READ_ALL, "subscription:write", "document:upload", "invoice:approve", "payment:verify", "renewal:decide", "approval:act", "report:export", "audit:read",
  ],
  department_manager: [...READ_ALL, "renewal:decide", "document:upload"],
  auditor: [...READ_ALL, "report:export", "audit:read", "ai:read", "settings:read"],
  viewer: ["dashboard:read", "vendor:read", "subscription:read", "renewal:read"],
};

export function hasPermission(role: UserRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role]?.includes(permission) ?? false;
}

export function permissionsFor(role: UserRole): readonly Permission[] {
  return ROLE_PERMISSIONS[role] ?? [];
}

/** Roles a member may assign when inviting (cannot grant above their own level). */
export function assignableRoles(role: UserRole): UserRole[] {
  if (role === "owner") return [...ROLES];
  if (role === "finance_admin") return ROLES.filter((r) => r !== "owner");
  return [];
}
