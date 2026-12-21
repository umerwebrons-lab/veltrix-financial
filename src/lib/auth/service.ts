import { and, desc, eq, isNotNull, isNull, gt, sql } from "drizzle-orm";
import { db, type DbOrTx } from "@/db";
import { users, sessions, memberships, organizations, invitations, mfaRecoveryCodes, passwordResets, trustedDevices } from "@/db/schema";
import type { UserRole } from "@/lib/rbac";
import { writeAudit } from "@/lib/audit";
import { rateLimit } from "@/lib/security/rate-limit";
import {
  hashPassword, verifyPassword, passwordPolicyError, randomToken, sha256, encryptSecret, decryptSecret,
} from "@/lib/security/crypto";
import { generateTotpSecret, verifyTotp, otpauthUri } from "@/lib/security/totp";

export const SESSION_ABSOLUTE_MS = 12 * 60 * 60 * 1000;
export const SESSION_IDLE_MS = 2 * 60 * 60 * 1000;
/** Counted from the day the device was remembered, never extended by using it. */
export const TRUSTED_DEVICE_MS = 30 * 24 * 60 * 60 * 1000;
const LOCKOUT_THRESHOLD = 5;
const LOCKOUT_MS = 15 * 60 * 1000;
const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const RESET_TTL_MS = 60 * 60 * 1000;

export class AuthError extends Error {
  constructor(public code: "invalid_credentials" | "locked" | "rate_limited" | "invalid_code" | "invalid_token" | "policy" | "no_membership", message: string) {
    super(message);
  }
}

export type SessionContext = {
  sessionId: string;
  userId: string;
  email: string;
  name: string;
  organizationId: string;
  organizationName: string;
  baseCurrency: string;
  timezone: string;
  /** Organization rule: invoices entered here are already paid. */
  invoicesArrivePaid: boolean;
  role: UserRole;
  mfaEnabled: boolean;
  mfaVerified: boolean;
  /** True when the user must complete MFA (verify or enroll) before using the app. */
  mfaPending: boolean;
};

type Meta = { ip?: string | null; userAgent?: string | null };

const normEmail = (e: string) => e.trim().toLowerCase();

async function createSessionRow(userId: string, organizationId: string, mfaVerified: boolean, meta: Meta) {
  const token = randomToken(32);
  await db.insert(sessions).values({
    userId, organizationId, mfaVerified,
    tokenHash: sha256(token),
    expiresAt: new Date(Date.now() + SESSION_ABSOLUTE_MS),
    ipAddress: meta.ip ?? null,
    userAgent: meta.userAgent?.slice(0, 300) ?? null,
  });
  return token;
}

// ── Login ────────────────────────────────────────────────────────────────────
export async function login(input: { email: string; password: string; deviceToken?: string | null } & Meta): Promise<{ token: string; mfaPending: boolean }> {
  const email = normEmail(input.email);
  if (!(await rateLimit(`login:ip:${input.ip ?? "unknown"}`, 30, 15 * 60)) || !(await rateLimit(`login:email:${email}`, 10, 15 * 60))) {
    throw new AuthError("rate_limited", "Too many attempts. Try again later.");
  }
  const [user] = await db.select().from(users).where(eq(users.email, email)).limit(1);

  if (user?.lockedUntil && user.lockedUntil > new Date()) {
    throw new AuthError("locked", "Account temporarily locked. Try again later.");
  }
  const ok = await verifyPassword(input.password, user?.passwordHash);
  if (!user || !ok || user.deactivatedAt) {
    if (user) {
      const failed = user.failedLoginCount + 1;
      await db.update(users).set({
        failedLoginCount: failed >= LOCKOUT_THRESHOLD ? 0 : failed,
        lockedUntil: failed >= LOCKOUT_THRESHOLD ? new Date(Date.now() + LOCKOUT_MS) : null,
      }).where(eq(users.id, user.id));
      await writeAudit(db, { userId: user.id, email, organizationId: null, ip: input.ip }, { action: "auth.login_failed" });
    }
    throw new AuthError("invalid_credentials", "Invalid email or password.");
  }

  const [membership] = await db.select({ organizationId: memberships.organizationId, requireMfa: organizations.requireMfa })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(and(eq(memberships.userId, user.id), eq(memberships.status, "active")))
    .orderBy(memberships.createdAt)
    .limit(1);
  if (!membership) throw new AuthError("no_membership", "Your account has no active organization access.");

  await db.update(users).set({ failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() }).where(eq(users.id, user.id));
  // A remembered device replaces the code only. The password above is always checked, and enrollment can't be skipped.
  const remembered = user.mfaEnabled && (await matchTrustedDevice(user.id, input.deviceToken));
  const mfaPending = !remembered && (user.mfaEnabled || membership.requireMfa);
  const token = await createSessionRow(user.id, membership.organizationId, !mfaPending, input);
  await writeAudit(db, { userId: user.id, email, organizationId: membership.organizationId, ip: input.ip }, { action: remembered ? "auth.device_used" : "auth.login" });
  return { token, mfaPending };
}

// ── Session resolution ───────────────────────────────────────────────────────
export async function resolveSession(token: string | undefined | null): Promise<SessionContext | null> {
  if (!token || token.length > 200) return null;
  const now = new Date();
  const [row] = await db
    .select({
      sessionId: sessions.id, lastSeenAt: sessions.lastSeenAt, mfaVerified: sessions.mfaVerified,
      userId: users.id, email: users.email, name: users.name, mfaEnabled: users.mfaEnabled,
      organizationId: organizations.id, organizationName: organizations.name, baseCurrency: organizations.baseCurrency,
      timezone: organizations.timezone, requireMfa: organizations.requireMfa, invoicesArrivePaid: organizations.invoicesArrivePaid, role: memberships.role,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .innerJoin(organizations, eq(organizations.id, sessions.organizationId))
    .innerJoin(memberships, and(eq(memberships.userId, users.id), eq(memberships.organizationId, organizations.id)))
    .where(and(
      eq(sessions.tokenHash, sha256(token)),
      isNull(sessions.revokedAt),
      gt(sessions.expiresAt, now),
      isNull(users.deactivatedAt),
      eq(memberships.status, "active"),
    ))
    .limit(1);
  if (!row) return null;
  if (now.getTime() - row.lastSeenAt.getTime() > SESSION_IDLE_MS) {
    await db.update(sessions).set({ revokedAt: now }).where(eq(sessions.id, row.sessionId));
    return null;
  }
  // Throttled activity update (once per minute).
  if (now.getTime() - row.lastSeenAt.getTime() > 60_000) {
    await db.update(sessions).set({ lastSeenAt: now }).where(eq(sessions.id, row.sessionId));
  }
  const needsMfa = row.mfaEnabled || row.requireMfa;
  return {
    sessionId: row.sessionId, userId: row.userId, email: row.email, name: row.name,
    organizationId: row.organizationId, organizationName: row.organizationName,
    baseCurrency: row.baseCurrency, timezone: row.timezone, invoicesArrivePaid: row.invoicesArrivePaid, role: row.role,
    mfaEnabled: row.mfaEnabled, mfaVerified: row.mfaVerified,
    mfaPending: needsMfa && !row.mfaVerified,
  };
}

export async function logout(token: string | undefined | null): Promise<void> {
  if (!token) return;
  await db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.tokenHash, sha256(token)));
}

export async function revokeAllSessions(userId: string): Promise<void> {
  await db.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
}

/** Replace the session token (prevents fixation) and mark MFA as verified. */
async function upgradeSession(ctx: SessionContext, oldToken: string, meta: Meta): Promise<string> {
  await logout(oldToken);
  return createSessionRow(ctx.userId, ctx.organizationId, true, meta);
}

// ── Remembered devices ───────────────────────────────────────────────────────
const liveDevice = (userId: string) => and(eq(trustedDevices.userId, userId), isNull(trustedDevices.revokedAt), gt(trustedDevices.expiresAt, new Date()));

async function matchTrustedDevice(userId: string, token: string | null | undefined): Promise<boolean> {
  if (!token || token.length > 200) return false;
  const rows = await db.update(trustedDevices).set({ lastUsedAt: new Date() }).where(and(liveDevice(userId), eq(trustedDevices.tokenHash, sha256(token)))).returning({ id: trustedDevices.id });
  return rows.length === 1;
}

/** Call right after a correct code. Returns the cookie token; `previous` (this browser's old one) stops working. */
export async function rememberDevice(sessionToken: string, previous: string | null | undefined, meta: Meta = {}): Promise<string> {
  const ctx = await resolveSession(sessionToken);
  if (!ctx || !ctx.mfaEnabled || !ctx.mfaVerified) throw new AuthError("invalid_token", "Session expired. Sign in again.");
  const token = randomToken(32);
  await db.transaction(async (tx) => {
    if (previous) await tx.update(trustedDevices).set({ revokedAt: new Date() }).where(and(liveDevice(ctx.userId), eq(trustedDevices.tokenHash, sha256(previous))));
    await tx.insert(trustedDevices).values({ userId: ctx.userId, tokenHash: sha256(token), expiresAt: new Date(Date.now() + TRUSTED_DEVICE_MS), ipAddress: meta.ip ?? null, userAgent: meta.userAgent?.slice(0, 300) ?? null });
    await writeAudit(tx, { userId: ctx.userId, email: ctx.email, organizationId: ctx.organizationId, ip: meta.ip }, { action: "auth.device_remembered" });
  });
  return token;
}

export async function listTrustedDevices(userId: string, currentToken?: string | null) {
  const rows = await db.select().from(trustedDevices).where(liveDevice(userId)).orderBy(desc(trustedDevices.lastUsedAt));
  const current = currentToken ? sha256(currentToken) : null;
  return rows.map((d) => ({ id: d.id, userAgent: d.userAgent, ipAddress: d.ipAddress, createdAt: d.createdAt, lastUsedAt: d.lastUsedAt, expiresAt: d.expiresAt, current: d.tokenHash === current }));
}

/** One device, or all of them. Only ever the caller's own. */
export async function forgetDevices(who: { userId: string; email?: string; organizationId: string; ip?: string | null }, deviceId: string | "all"): Promise<number> {
  return db.transaction(async (tx) => {
    const rows = await tx.update(trustedDevices).set({ revokedAt: new Date() }).where(and(liveDevice(who.userId), deviceId === "all" ? undefined : eq(trustedDevices.id, deviceId))).returning({ id: trustedDevices.id });
    if (rows.length) await writeAudit(tx, who, { action: "auth.device_removed", after: { devices: rows.length } });
    return rows.length;
  });
}

/** Password changed or access suspended: every device has to enter a code again. */
export const revokeTrustedDevices = (tx: DbOrTx, userId: string) => tx.update(trustedDevices).set({ revokedAt: new Date() }).where(liveDevice(userId));

// ── MFA ──────────────────────────────────────────────────────────────────────
export async function verifyMfa(token: string, code: string, meta: Meta = {}): Promise<string> {
  const ctx = await resolveSession(token);
  if (!ctx || !ctx.mfaEnabled) throw new AuthError("invalid_token", "Session expired. Sign in again.");
  if (!(await rateLimit(`mfa:${ctx.userId}`, 10, 15 * 60))) throw new AuthError("rate_limited", "Too many attempts. Try again later.");

  const [user] = await db.select({ secret: users.mfaSecretEnc }).from(users).where(eq(users.id, ctx.userId));
  const trimmed = code.trim();
  let ok = false;
  if (/^\d{6}$/.test(trimmed) && user?.secret) {
    ok = verifyTotp(decryptSecret(user.secret), trimmed) !== null;
  } else if (/^[a-z0-9]{5}-[a-z0-9]{5}$/i.test(trimmed)) {
    // Recovery code — single use.
    const used = await db.update(mfaRecoveryCodes).set({ usedAt: new Date() })
      .where(and(eq(mfaRecoveryCodes.userId, ctx.userId), eq(mfaRecoveryCodes.codeHash, sha256(trimmed.toLowerCase())), isNull(mfaRecoveryCodes.usedAt)))
      .returning({ id: mfaRecoveryCodes.id });
    ok = used.length === 1;
  }
  if (!ok) {
    await writeAudit(db, { userId: ctx.userId, organizationId: ctx.organizationId, ip: meta.ip }, { action: "auth.mfa_failed" });
    throw new AuthError("invalid_code", "Invalid verification code.");
  }
  await writeAudit(db, { userId: ctx.userId, organizationId: ctx.organizationId, ip: meta.ip }, { action: "auth.mfa_verified" });
  return upgradeSession(ctx, token, meta);
}

export async function beginMfaEnrollment(token: string): Promise<{ secret: string; uri: string }> {
  const ctx = await resolveSession(token);
  if (!ctx) throw new AuthError("invalid_token", "Session expired.");
  if (ctx.mfaEnabled) throw new AuthError("policy", "MFA is already enabled.");
  const secret = generateTotpSecret();
  await db.update(users).set({ mfaSecretEnc: encryptSecret(secret) }).where(eq(users.id, ctx.userId));
  return { secret, uri: otpauthUri(secret, ctx.email) };
}

export async function confirmMfaEnrollment(token: string, code: string, meta: Meta = {}): Promise<{ token: string; recoveryCodes: string[] }> {
  const ctx = await resolveSession(token);
  if (!ctx) throw new AuthError("invalid_token", "Session expired.");
  if (!(await rateLimit(`mfa:${ctx.userId}`, 10, 15 * 60))) throw new AuthError("rate_limited", "Too many attempts.");
  const [user] = await db.select({ secret: users.mfaSecretEnc, enabled: users.mfaEnabled }).from(users).where(eq(users.id, ctx.userId));
  if (!user?.secret || user.enabled) throw new AuthError("policy", "Start MFA setup first.");
  if (verifyTotp(decryptSecret(user.secret), code) === null) throw new AuthError("invalid_code", "Invalid verification code.");

  const recoveryCodes = newRecoveryCodes();
  await db.transaction(async (tx) => {
    await tx.update(users).set({ mfaEnabled: true }).where(eq(users.id, ctx.userId));
    await tx.delete(mfaRecoveryCodes).where(eq(mfaRecoveryCodes.userId, ctx.userId));
    await tx.insert(mfaRecoveryCodes).values(recoveryCodes.map((c) => ({ userId: ctx.userId, codeHash: sha256(c) })));
    await writeAudit(tx, { userId: ctx.userId, organizationId: ctx.organizationId, ip: meta.ip }, { action: "auth.mfa_enrolled" });
  });
  return { token: await upgradeSession(ctx, token, meta), recoveryCodes };
}

const RECOVERY_CODES = 10;
function newRecoveryCodes(): string[] {
  return Array.from({ length: RECOVERY_CODES }, () => {
    const raw = randomToken(8).toLowerCase().replace(/[^a-z0-9]/g, "").padEnd(10, "x").slice(0, 10);
    return `${raw.slice(0, 5)}-${raw.slice(5)}`;
  });
}

export async function recoveryCodesLeft(userId: string): Promise<number> {
  const rows = await db.select({ id: mfaRecoveryCodes.id }).from(mfaRecoveryCodes).where(and(eq(mfaRecoveryCodes.userId, userId), isNull(mfaRecoveryCodes.usedAt)));
  return rows.length;
}

/** New recovery codes for yourself; the old ones stop working. Needs a current code from the app, not a recovery code. */
export async function renewRecoveryCodes(sessionToken: string, code: string, meta: Meta = {}): Promise<string[]> {
  const ctx = await resolveSession(sessionToken);
  if (!ctx || ctx.mfaPending || !ctx.mfaEnabled) throw new AuthError("invalid_token", "Session expired. Sign in again.");
  if (!(await rateLimit(`mfa:${ctx.userId}`, 10, 15 * 60))) throw new AuthError("rate_limited", "Too many attempts. Try again later.");
  const [user] = await db.select({ secret: users.mfaSecretEnc }).from(users).where(eq(users.id, ctx.userId));
  if (!/^\d{6}$/.test(code.trim()) || !user?.secret || verifyTotp(decryptSecret(user.secret), code.trim()) === null) {
    throw new AuthError("invalid_code", "Enter the 6-digit code your authenticator app shows now.");
  }
  const codes = newRecoveryCodes();
  await db.transaction(async (tx) => {
    await tx.delete(mfaRecoveryCodes).where(eq(mfaRecoveryCodes.userId, ctx.userId));
    await tx.insert(mfaRecoveryCodes).values(codes.map((c) => ({ userId: ctx.userId, codeHash: sha256(c) })));
    await writeAudit(tx, { userId: ctx.userId, email: ctx.email, organizationId: ctx.organizationId, ip: meta.ip }, { action: "auth.recovery_codes_renewed" });
  });
  return codes;
}

/**
 * Someone lost their phone and their recovery codes: forget their authenticator so they set up a new one at the next sign-in.
 * Signs them out everywhere. Call inside the transaction that checked the caller may do it.
 */
export async function clearMfa(tx: DbOrTx, userId: string): Promise<void> {
  await tx.update(users).set({ mfaEnabled: false, mfaSecretEnc: null, updatedAt: sql`now()` }).where(eq(users.id, userId));
  await tx.delete(mfaRecoveryCodes).where(eq(mfaRecoveryCodes.userId, userId));
  await tx.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
  await revokeTrustedDevices(tx, userId);
}

// ── Invitations (invitation-only accounts) ───────────────────────────────────
export async function createInvitation(input: {
  organizationId: string; email: string; role: UserRole; invitedBy: string | null;
}): Promise<{ token: string; invitationId: string }> {
  const email = normEmail(input.email);
  const token = randomToken(32);
  const [row] = await db.transaction(async (tx) => {
    // Revoke earlier open invitations for the same address.
    await tx.update(invitations).set({ revokedAt: new Date() })
      .where(and(eq(invitations.organizationId, input.organizationId), eq(invitations.email, email), isNull(invitations.acceptedAt), isNull(invitations.revokedAt)));
    const inserted = await tx.insert(invitations).values({
      organizationId: input.organizationId, email, role: input.role, invitedBy: input.invitedBy,
      tokenHash: sha256(token), expiresAt: new Date(Date.now() + INVITE_TTL_MS),
    }).returning({ id: invitations.id });
    await writeAudit(tx, { userId: input.invitedBy, organizationId: input.organizationId }, {
      action: "team.invite", resourceType: "invitation", resourceId: inserted[0]!.id, after: { email, role: input.role },
    });
    return inserted;
  });
  return { token, invitationId: row!.id };
}

export async function getInvitation(token: string) {
  const [inv] = await db.select({
    id: invitations.id, email: invitations.email, role: invitations.role,
    organizationId: invitations.organizationId, organizationName: organizations.name,
  })
    .from(invitations)
    .innerJoin(organizations, eq(organizations.id, invitations.organizationId))
    .where(and(eq(invitations.tokenHash, sha256(token)), isNull(invitations.acceptedAt), isNull(invitations.revokedAt), gt(invitations.expiresAt, new Date())))
    .limit(1);
  return inv ?? null;
}

export async function acceptInvitation(input: { token: string; name: string; password: string } & Meta): Promise<{ token: string }> {
  if (!(await rateLimit(`invite:ip:${input.ip ?? "unknown"}`, 20, 15 * 60))) throw new AuthError("rate_limited", "Too many attempts.");
  const inv = await getInvitation(input.token);
  if (!inv) throw new AuthError("invalid_token", "This invitation is invalid or has expired.");

  const [existing] = await db.select().from(users).where(eq(users.email, inv.email)).limit(1);
  if (!existing || !existing.passwordHash) {
    const policy = passwordPolicyError(input.password);
    if (policy) throw new AuthError("policy", policy);
  } else if (!(await verifyPassword(input.password, existing.passwordHash))) {
    // Existing account joining another org must prove ownership with its current password.
    throw new AuthError("invalid_credentials", "Enter your existing Veltrix password to accept.");
  }
  const name = input.name.trim().slice(0, 120) || inv.email;

  const userId = await db.transaction(async (tx) => {
    // Claim the invitation atomically (prevents double acceptance).
    const claimed = await tx.update(invitations).set({ acceptedAt: new Date() })
      .where(and(eq(invitations.id, inv.id), isNull(invitations.acceptedAt), isNull(invitations.revokedAt)))
      .returning({ id: invitations.id });
    if (claimed.length !== 1) throw new AuthError("invalid_token", "This invitation was already used.");

    let uid = existing?.id;
    if (!uid) {
      const [u] = await tx.insert(users).values({ email: inv.email, name, passwordHash: await hashPassword(input.password) }).returning({ id: users.id });
      uid = u!.id;
    } else if (!existing!.passwordHash) {
      await tx.update(users).set({ name, passwordHash: await hashPassword(input.password) }).where(eq(users.id, uid));
    }
    await tx.insert(memberships).values({ organizationId: inv.organizationId, userId: uid, role: inv.role })
      .onConflictDoUpdate({ target: [memberships.organizationId, memberships.userId], set: { role: inv.role, status: "active" } });
    await writeAudit(tx, { userId: uid, email: inv.email, organizationId: inv.organizationId, ip: input.ip }, {
      action: "team.invite_accepted", resourceType: "invitation", resourceId: inv.id,
    });
    return uid;
  });

  const [org] = await db.select({ requireMfa: organizations.requireMfa }).from(organizations).where(eq(organizations.id, inv.organizationId));
  const [u] = await db.select({ mfaEnabled: users.mfaEnabled }).from(users).where(eq(users.id, userId));
  const token = await createSessionRow(userId, inv.organizationId, !(org?.requireMfa || u?.mfaEnabled), input);
  return { token };
}

// ── Bootstrap (CLI only) ─────────────────────────────────────────────────────
export async function bootstrapOrganization(input: { name: string; slug: string; ownerEmail: string; baseCurrency?: string; timezone?: string }) {
  const [org] = await db.insert(organizations).values({
    name: input.name, slug: input.slug, baseCurrency: input.baseCurrency ?? "USD", timezone: input.timezone ?? "UTC",
  }).returning({ id: organizations.id });
  const invite = await createInvitation({ organizationId: org!.id, email: input.ownerEmail, role: "owner", invitedBy: null });
  return { organizationId: org!.id, inviteToken: invite.token };
}

// ── Passwords ────────────────────────────────────────────────────────────────
/** New password: signs the person out everywhere, forgets their devices and cancels open reset links. */
async function setPassword(tx: DbOrTx, userId: string, password: string) {
  await tx.update(users).set({ passwordHash: await hashPassword(password), failedLoginCount: 0, lockedUntil: null, updatedAt: sql`now()` }).where(eq(users.id, userId));
  await tx.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
  await revokeTrustedDevices(tx, userId);
  await tx.update(passwordResets).set({ usedAt: new Date() }).where(and(eq(passwordResets.userId, userId), isNull(passwordResets.usedAt)));
}

/** Changes your own password. Every session ends; the returned token is a fresh one for the browser that asked. */
export async function changePassword(sessionToken: string, current: string, next: string, meta: Meta = {}): Promise<string> {
  const ctx = await resolveSession(sessionToken);
  if (!ctx || ctx.mfaPending) throw new AuthError("invalid_token", "Session expired. Sign in again.");
  if (!(await rateLimit(`password:${ctx.userId}`, 10, 15 * 60))) throw new AuthError("rate_limited", "Too many attempts. Try again later.");
  const [u] = await db.select({ hash: users.passwordHash }).from(users).where(eq(users.id, ctx.userId));
  if (!(await verifyPassword(current, u?.hash))) throw new AuthError("invalid_credentials", "Current password is incorrect.");
  const policy = passwordPolicyError(next);
  if (policy) throw new AuthError("policy", policy);
  if (current === next) throw new AuthError("policy", "Choose a password you aren't using now.");
  await db.transaction(async (tx) => {
    await setPassword(tx, ctx.userId, next);
    await writeAudit(tx, { userId: ctx.userId, email: ctx.email, organizationId: ctx.organizationId, ip: meta.ip }, { action: "auth.password_changed" });
  });
  return createSessionRow(ctx.userId, ctx.organizationId, ctx.mfaVerified, meta);
}

/**
 * A link token for choosing a new password, or null when there's no account that could use it.
 * Callers must not reveal which it was. The token is only ever e-mailed, or printed by the server's own CLI.
 */
export async function requestPasswordReset(emailRaw: string, meta: Meta = {}): Promise<{ token: string; email: string } | null> {
  const email = normEmail(emailRaw);
  if (!(await rateLimit(`reset:email:${email}`, 3, 15 * 60))) return null;
  const [user] = await db.select({ id: users.id }).from(users)
    .innerJoin(memberships, and(eq(memberships.userId, users.id), eq(memberships.status, "active")))
    .where(and(eq(users.email, email), isNull(users.deactivatedAt), isNotNull(users.passwordHash))).limit(1);
  if (!user) return null;
  const token = randomToken(32);
  await db.insert(passwordResets).values({ userId: user.id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + RESET_TTL_MS) });
  await writeAudit(db, { userId: user.id, email, organizationId: null, ip: meta.ip }, { action: "auth.password_reset_requested" });
  return { token, email };
}

const liveReset = (token: string) => and(eq(passwordResets.tokenHash, sha256(token)), isNull(passwordResets.usedAt), gt(passwordResets.expiresAt, new Date()));

export async function isResetTokenValid(token: string): Promise<boolean> {
  if (!token || token.length > 100) return false;
  return (await db.select({ id: passwordResets.id }).from(passwordResets).where(liveReset(token)).limit(1)).length === 1;
}

/** Doesn't sign anyone in: the new password and the verification code are both asked for next. */
export async function resetPassword(token: string, password: string, meta: Meta = {}): Promise<void> {
  if (!(await rateLimit(`reset:ip:${meta.ip ?? "unknown"}`, 20, 15 * 60))) throw new AuthError("rate_limited", "Too many attempts. Try again later.");
  const policy = passwordPolicyError(password);
  if (policy) throw new AuthError("policy", policy);
  const bad = () => new AuthError("invalid_token", "This link has expired or was already used. Ask for a new one.");
  if (!token || token.length > 100) throw bad();
  await db.transaction(async (tx) => {
    // Claimed first, so the same link can't be used twice at once.
    const [claimed] = await tx.update(passwordResets).set({ usedAt: new Date() }).where(liveReset(token)).returning({ userId: passwordResets.userId });
    if (!claimed) throw bad();
    const [u] = await tx.select({ email: users.email }).from(users).where(and(eq(users.id, claimed.userId), isNull(users.deactivatedAt)));
    if (!u) throw bad();
    await setPassword(tx, claimed.userId, password);
    await writeAudit(tx, { userId: claimed.userId, email: u.email, organizationId: null, ip: meta.ip }, { action: "auth.password_reset" });
  });
}
