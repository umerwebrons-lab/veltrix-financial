import { and, eq, inArray } from "drizzle-orm";
import type { DbOrTx } from "@/db";
import { memberships, notifications } from "@/db/schema";
import { hasPermission, ROLES, type Permission, type UserRole } from "@/lib/rbac";

export type Notification = {
  organizationId: string;
  userIds: (string | null | undefined)[];
  type: "renewal" | "approval" | "approval_result" | "subscription" | "budget" | "system";
  title: string;
  body?: string | null;
  href?: string | null;
  /** Same user + same key = the same notification, however often it's attempted. */
  dedupeKey: string;
  email?: boolean;
};

/** Creates in-app notifications (and queues e-mail). Call inside the transaction that causes them. */
export async function notify(tx: DbOrTx, n: Notification): Promise<number> {
  const ids = [...new Set(n.userIds.filter((u): u is string => !!u))];
  if (!ids.length) return 0;
  const rows = await tx.insert(notifications).values(ids.map((userId) => ({
    organizationId: n.organizationId, userId, type: n.type, title: n.title.slice(0, 300), body: n.body?.slice(0, 2000) ?? null,
    href: n.href ?? null, dedupeKey: n.dedupeKey, emailStatus: n.email ? "queued" : null,
  }))).onConflictDoNothing().returning({ id: notifications.id });
  return rows.length;
}

/** Active members whose role passes `match`. */
export async function activeMembers(tx: DbOrTx, organizationId: string, match: (role: UserRole) => boolean): Promise<string[]> {
  const roles = ROLES.filter(match);
  if (!roles.length) return [];
  const rows = await tx.select({ userId: memberships.userId }).from(memberships)
    .where(and(eq(memberships.organizationId, organizationId), eq(memberships.status, "active"), inArray(memberships.role, roles)));
  return rows.map((r) => r.userId);
}

export const membersWith = (tx: DbOrTx, organizationId: string, ...permissions: Permission[]) =>
  activeMembers(tx, organizationId, (r) => permissions.every((p) => hasPermission(r, p)));

/** The subscription owner (if still a member) plus the people responsible for finance. */
export async function renewalRecipients(tx: DbOrTx, organizationId: string, ownerId: string | null): Promise<string[]> {
  const finance = await activeMembers(tx, organizationId, (r) => r === "owner" || r === "finance_admin");
  if (!ownerId || finance.includes(ownerId)) return finance;
  const [m] = await tx.select({ id: memberships.id }).from(memberships)
    .where(and(eq(memberships.organizationId, organizationId), eq(memberships.userId, ownerId), eq(memberships.status, "active")));
  return m ? [ownerId, ...finance] : finance;
}
