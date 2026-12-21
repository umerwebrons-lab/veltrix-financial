import { and, eq, isNull, gt, asc, desc, sql } from "drizzle-orm";
import { db, type DbOrTx } from "@/db";
import { memberships, users, invitations, organizations, sessions } from "@/db/schema";
import { writeAudit } from "@/lib/audit";
import { log } from "@/lib/logger";
import { getMailer, invitationMail } from "@/lib/mailer";
import { assignableRoles, ROLES, ROLE_LABELS, type UserRole } from "@/lib/rbac";
import { clearMfa, createInvitation, revokeTrustedDevices } from "@/lib/auth/service";
import { type Actor, DomainError, assertCan, auditActor } from "./common";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function listMembers(organizationId: string) {
  return db.select({
    membershipId: memberships.id, userId: users.id, name: users.name, email: users.email, role: memberships.role,
    status: memberships.status, mfaEnabled: users.mfaEnabled, lastLoginAt: users.lastLoginAt, joinedAt: memberships.createdAt,
  }).from(memberships).innerJoin(users, eq(users.id, memberships.userId))
    .where(eq(memberships.organizationId, organizationId)).orderBy(asc(users.name), asc(users.email));
}

export async function listOpenInvitations(organizationId: string) {
  return db.select({ id: invitations.id, email: invitations.email, role: invitations.role, expiresAt: invitations.expiresAt, createdAt: invitations.createdAt })
    .from(invitations)
    .where(and(eq(invitations.organizationId, organizationId), isNull(invitations.acceptedAt), isNull(invitations.revokedAt), gt(invitations.expiresAt, new Date())))
    .orderBy(desc(invitations.createdAt));
}

function assertAssignable(actor: Actor, role: string): UserRole {
  if (!(ROLES as readonly string[]).includes(role)) throw new DomainError("invalid", "Choose a valid role.");
  if (!assignableRoles(actor.role).includes(role as UserRole)) throw new DomainError("forbidden", "You can't assign that role.");
  return role as UserRole;
}

/** Returns the raw invitation token once; only its hash is stored. Also e-mails it when a mail server is set up. */
export async function inviteMember(actor: Actor, input: { email: string; role: string }): Promise<{ token: string; invitationId: string; email: "sent" | "failed" | "off" }> {
  assertCan(actor, "team:manage");
  const role = assertAssignable(actor, input.role);
  const email = input.email.trim().toLowerCase();
  if (!EMAIL.test(email) || email.length > 254) throw new DomainError("invalid", "Enter a valid email address.");
  const [existing] = await db.select({ id: memberships.id }).from(memberships).innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.organizationId, actor.organizationId), eq(users.email, email)));
  if (existing) throw new DomainError("duplicate", "That person is already a member of this organization.");
  const invitation = await createInvitation({ organizationId: actor.organizationId, email, role, invitedBy: actor.userId });
  const mailer = getMailer();
  if (!mailer) return { ...invitation, email: "off" };
  try {
    const [org] = await db.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, actor.organizationId));
    await mailer.send(invitationMail({ to: email, organization: org!.name, role: ROLE_LABELS[role], token: invitation.token }));
    return { ...invitation, email: "sent" };
  } catch (e) {
    // The invitation itself is fine: its link can still be copied.
    log.warn("email.invitation_failed", { invitation_id: invitation.invitationId, error: e instanceof Error ? e.message : String(e) });
    return { ...invitation, email: "failed" };
  }
}

export async function revokeInvitation(actor: Actor, invitationId: string): Promise<void> {
  assertCan(actor, "team:manage");
  await db.transaction(async (tx) => {
    const [inv] = await tx.update(invitations).set({ revokedAt: new Date() })
      .where(and(eq(invitations.id, invitationId), eq(invitations.organizationId, actor.organizationId), isNull(invitations.acceptedAt), isNull(invitations.revokedAt)))
      .returning();
    if (!inv) throw new DomainError("not_found", "Invitation not found or already used.");
    await writeAudit(tx, auditActor(actor), { action: "team.invite_revoke", resourceType: "invitation", resourceId: invitationId, before: { email: inv.email, role: inv.role } });
  });
}

async function activeOwnerCount(tx: DbOrTx, organizationId: string): Promise<number> {
  const [r] = await tx.select({ n: sql<number>`COUNT(*)`.mapWith(Number) }).from(memberships)
    .where(and(eq(memberships.organizationId, organizationId), eq(memberships.role, "owner"), eq(memberships.status, "active")));
  return r?.n ?? 0;
}

async function lockMembership(tx: DbOrTx, actor: Actor, userId: string) {
  // Lock every owner row too, so two concurrent demotions can't both pass the "last owner" check.
  await tx.select({ id: memberships.id }).from(memberships)
    .where(and(eq(memberships.organizationId, actor.organizationId), eq(memberships.role, "owner"))).for("update");
  const [m] = await tx.select().from(memberships)
    .where(and(eq(memberships.organizationId, actor.organizationId), eq(memberships.userId, userId))).for("update");
  if (!m) throw new DomainError("not_found", "Member not found.");
  return m;
}

export async function changeMemberRole(actor: Actor, userId: string, roleRaw: string): Promise<void> {
  assertCan(actor, "team:manage");
  const role = assertAssignable(actor, roleRaw);
  await db.transaction(async (tx) => {
    const m = await lockMembership(tx, actor, userId);
    if (m.role === role) return;
    if (m.role === "owner" && actor.role !== "owner") throw new DomainError("forbidden", "Only an owner can change another owner's role.");
    if (m.role === "owner" && m.status === "active" && (await activeOwnerCount(tx, actor.organizationId)) <= 1) {
      throw new DomainError("conflict", "The organization needs at least one active owner. Make someone else an owner first.");
    }
    await tx.update(memberships).set({ role }).where(eq(memberships.id, m.id));
    // Force re-authentication so new permissions apply immediately everywhere.
    await tx.update(sessions).set({ revokedAt: new Date() })
      .where(and(eq(sessions.userId, userId), eq(sessions.organizationId, actor.organizationId), isNull(sessions.revokedAt)));
    await writeAudit(tx, auditActor(actor), { action: "team.role_change", resourceType: "membership", resourceId: m.id, before: { role: m.role }, after: { role } });
  });
}

export async function setMemberSuspended(actor: Actor, userId: string, suspended: boolean): Promise<void> {
  assertCan(actor, "team:manage");
  if (userId === actor.userId) throw new DomainError("conflict", "You can't suspend yourself.");
  await db.transaction(async (tx) => {
    const m = await lockMembership(tx, actor, userId);
    const next = suspended ? "suspended" : "active";
    if (m.status === next) return;
    if (m.role === "owner" && actor.role !== "owner") throw new DomainError("forbidden", "Only a super admin can suspend or restore a super admin.");
    if (suspended && m.role === "owner" && (await activeOwnerCount(tx, actor.organizationId)) <= 1) {
      throw new DomainError("conflict", "You can't suspend the last active super admin.");
    }
    await tx.update(memberships).set({ status: next }).where(eq(memberships.id, m.id));
    if (suspended) {
      await tx.update(sessions).set({ revokedAt: new Date() })
        .where(and(eq(sessions.userId, userId), eq(sessions.organizationId, actor.organizationId), isNull(sessions.revokedAt)));
      await revokeTrustedDevices(tx, userId);
    }
    await writeAudit(tx, auditActor(actor), { action: suspended ? "team.suspend" : "team.reactivate", resourceType: "membership", resourceId: m.id, before: { status: m.status }, after: { status: next } });
  });
}

/** For someone who lost both their phone and their recovery codes. They set up a new authenticator at the next sign-in. */
export async function resetMemberMfa(actor: Actor, userId: string): Promise<void> {
  assertCan(actor, "team:manage");
  if (userId === actor.userId) throw new DomainError("conflict", "You can't reset your own two-step verification. Ask another administrator.");
  await db.transaction(async (tx) => {
    const m = await lockMembership(tx, actor, userId);
    if (m.role === "owner" && actor.role !== "owner") throw new DomainError("forbidden", "Only a super admin can reset a super admin's two-step verification.");
    const [u] = await tx.select({ mfaEnabled: users.mfaEnabled }).from(users).where(eq(users.id, userId));
    if (!u?.mfaEnabled) throw new DomainError("conflict", "Two-step verification isn't set up for this person.");
    await clearMfa(tx, userId);
    await writeAudit(tx, auditActor(actor), { action: "team.mfa_reset", resourceType: "membership", resourceId: m.id });
  });
}
