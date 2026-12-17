import { auditEvents } from "@/db/schema";
import type { DbOrTx } from "@/db";

export type AuditActor = { userId: string | null; email?: string | null; organizationId: string | null; ip?: string | null };

/**
 * Append an audit event. Call inside the same transaction as the mutation so
 * the change and its audit record commit (or roll back) together.
 */
export async function writeAudit(
  tx: DbOrTx,
  actor: AuditActor,
  event: { action: string; resourceType?: string; resourceId?: string; before?: unknown; after?: unknown },
): Promise<void> {
  await tx.insert(auditEvents).values({
    organizationId: actor.organizationId,
    actorId: actor.userId,
    actorEmail: actor.email ?? null,
    action: event.action,
    resourceType: event.resourceType ?? null,
    resourceId: event.resourceId ?? null,
    before: (event.before ?? null) as never,
    after: (event.after ?? null) as never,
    ipAddress: actor.ip ?? null,
  });
}
