/** Shared approval-request plumbing. The decisions themselves live with the thing being approved (invoices, payments, renewals). */
import { and, eq, isNull, sql } from "drizzle-orm";
import type { DbOrTx } from "@/db";
import { approvalRequests, notifications } from "@/db/schema";
import { formatMoney } from "@/lib/money";
import type { Permission } from "@/lib/rbac";
import { membersWith, notify } from "./notify";

export type ApprovalType = "invoice_approval" | "payment_verification" | "renewal";
export const RESOURCE: Record<ApprovalType, string> = { invoice_approval: "invoice", payment_verification: "payment", renewal: "renewal" };
/** What someone needs, besides approval:act, to decide each type. */
export const DECIDE_PERMISSION: Record<ApprovalType, Permission> = {
  invoice_approval: "invoice:approve", payment_verification: "payment:verify", renewal: "renewal:decide",
};

type Ref = { organizationId: string; type: ApprovalType; resourceId: string };

const openRequest = (r: Ref) => and(
  eq(approvalRequests.organizationId, r.organizationId), eq(approvalRequests.type, r.type),
  eq(approvalRequests.resourceId, r.resourceId), eq(approvalRequests.status, "pending"),
);

/** Opens a request and tells the people who can decide it. Does nothing if one is already open. */
export async function openApproval(tx: DbOrTx, r: Ref & {
  title: string; amount: string; currencyCode: string; requestedBy: string | null; dueAt?: Date | null; body?: string;
}): Promise<string | null> {
  const [row] = await tx.insert(approvalRequests).values({
    organizationId: r.organizationId, type: r.type, resourceType: RESOURCE[r.type], resourceId: r.resourceId, title: r.title,
    amount: r.amount, currencyCode: r.currencyCode, requestedBy: r.requestedBy, dueAt: r.dueAt ?? null,
  }).onConflictDoNothing().returning({ id: approvalRequests.id });
  if (!row) return null;
  const people = await membersWith(tx, r.organizationId, "approval:act", DECIDE_PERMISSION[r.type]);
  await notify(tx, {
    organizationId: r.organizationId, userIds: people.filter((u) => u !== r.requestedBy), type: "approval",
    title: `Needs your approval: ${r.title}`, body: r.body ?? formatMoney(r.amount, r.currencyCode), href: "/approvals", dedupeKey: `approval:${row.id}`, email: true,
  });
  return row.id;
}

/** Keeps an open request in step with the thing it's about, so nobody approves an outdated amount. */
export async function refreshApproval(tx: DbOrTx, r: Ref & { title: string; amount: string; currencyCode: string; dueAt?: Date | null }): Promise<void> {
  await tx.update(approvalRequests).set({
    title: r.title, amount: r.amount, currencyCode: r.currencyCode, ...(r.dueAt !== undefined ? { dueAt: r.dueAt } : {}), updatedAt: new Date(),
  }).where(openRequest(r));
}

/** Closes the open request, if any. `cancelled` = it no longer needs a decision. The requester hears about real decisions. */
export async function resolveApproval(tx: DbOrTx, r: Ref & {
  status: "approved" | "rejected" | "cancelled"; by: string | null; note?: string | null; href?: string;
}): Promise<boolean> {
  const [row] = await tx.update(approvalRequests)
    .set({ status: r.status, resolvedBy: r.by, resolvedAt: new Date(), resolutionNote: r.note ?? null, updatedAt: new Date() })
    .where(openRequest(r)).returning();
  if (!row) return false;
  // Nobody needs to act any more: clear the request from everyone's unread list and don't e-mail it late.
  await tx.update(notifications)
    .set({ readAt: new Date(), emailStatus: sql`CASE WHEN ${notifications.emailStatus} = 'queued' THEN NULL ELSE ${notifications.emailStatus} END` })
    .where(and(eq(notifications.organizationId, r.organizationId), eq(notifications.dedupeKey, `approval:${row.id}`), isNull(notifications.readAt)));
  if (r.status !== "cancelled" && row.requestedBy && row.requestedBy !== r.by) {
    await notify(tx, {
      organizationId: r.organizationId, userIds: [row.requestedBy], type: "approval_result",
      title: `${r.status === "approved" ? "Approved" : "Not approved"}: ${row.title}`, body: r.note ?? null, href: r.href ?? null, dedupeKey: `approval-result:${row.id}`, email: true,
    });
  }
  return true;
}
