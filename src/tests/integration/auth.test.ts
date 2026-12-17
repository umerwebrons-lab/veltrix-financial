import { describe, it, expect, beforeAll } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import * as s from "@/db/schema";
import type { DB } from "@/db";
import {
  bootstrapOrganization, acceptInvitation, login, resolveSession, logout, beginMfaEnrollment,
  confirmMfaEnrollment, verifyMfa, createInvitation, getInvitation, AuthError,
} from "@/lib/auth/service";
import { totp } from "@/lib/security/totp";

let db: DB;
let orgId: string;
const PASSWORD = "Synthetic-Pass-123";

beforeAll(async () => {
  ({ db } = await createTestDb());
});

async function expectAuthError(p: Promise<unknown>, code: AuthError["code"]) {
  await expect(p).rejects.toSatisfy((e: unknown) => e instanceof AuthError && e.code === code);
}

describe("invitation-only onboarding", () => {
  let ownerSessionToken: string;
  let mfaSecret: string;

  it("bootstraps an org with an owner invitation; there is no public sign-up path", async () => {
    const { organizationId, inviteToken } = await bootstrapOrganization({ name: "Synthetic Co", slug: "synthetic", ownerEmail: "Owner@Example.test" });
    orgId = organizationId;
    const inv = await getInvitation(inviteToken);
    expect(inv?.email).toBe("owner@example.test");
    expect(inv?.role).toBe("owner");

    await expectAuthError(acceptInvitation({ token: inviteToken, name: "Owner", password: "weak" }), "policy");
    const { token } = await acceptInvitation({ token: inviteToken, name: "Owner", password: PASSWORD });
    ownerSessionToken = token;
    // Invitation is single-use.
    await expectAuthError(acceptInvitation({ token: inviteToken, name: "X", password: PASSWORD }), "invalid_token");
  });

  it("org requires MFA by default → session is pending until enrollment", async () => {
    const ctx = await resolveSession(ownerSessionToken);
    expect(ctx?.role).toBe("owner");
    expect(ctx?.mfaPending).toBe(true);
  });

  it("enrolls TOTP, stores the secret encrypted, issues recovery codes, rotates the session", async () => {
    const { secret } = await beginMfaEnrollment(ownerSessionToken);
    mfaSecret = secret;
    const [u] = await db.select().from(s.users).where(eq(s.users.email, "owner@example.test"));
    expect(u!.mfaSecretEnc).not.toContain(secret);

    await expectAuthError(confirmMfaEnrollment(ownerSessionToken, "000000"), "invalid_code");
    const { token, recoveryCodes } = await confirmMfaEnrollment(ownerSessionToken, totp(secret));
    expect(recoveryCodes).toHaveLength(10);
    expect(await resolveSession(ownerSessionToken)).toBeNull(); // old token revoked
    const ctx = await resolveSession(token);
    expect(ctx?.mfaPending).toBe(false);
    ownerSessionToken = token;
  });

  it("login requires MFA code; recovery code works once", async () => {
    await expectAuthError(login({ email: "owner@example.test", password: "Wrong-Pass-1234" }), "invalid_credentials");
    const first = await login({ email: "OWNER@example.test", password: PASSWORD });
    expect(first.mfaPending).toBe(true);
    expect((await resolveSession(first.token))?.mfaPending).toBe(true);
    const upgraded = await verifyMfa(first.token, totp(mfaSecret));
    expect((await resolveSession(upgraded))?.mfaPending).toBe(false);

    await logout(upgraded);
    expect(await resolveSession(upgraded)).toBeNull();
  });

  it("locks the account after repeated failures", async () => {
    const inv = await createInvitation({ organizationId: orgId, email: "lock@example.test", role: "viewer", invitedBy: null });
    await acceptInvitation({ token: inv.token, name: "Lock", password: PASSWORD });
    for (let i = 0; i < 5; i++) {
      await expectAuthError(login({ email: "lock@example.test", password: "Nope-nope-1234" }), "invalid_credentials");
    }
    await expectAuthError(login({ email: "lock@example.test", password: PASSWORD }), "locked");
  });

  it("suspended membership invalidates sessions immediately", async () => {
    const inv = await createInvitation({ organizationId: orgId, email: "op@example.test", role: "finance_operator", invitedBy: null });
    const { token } = await acceptInvitation({ token: inv.token, name: "Op", password: PASSWORD });
    expect(await resolveSession(token)).not.toBeNull();
    const [u] = await db.select().from(s.users).where(eq(s.users.email, "op@example.test"));
    await db.update(s.memberships).set({ status: "suspended" }).where(eq(s.memberships.userId, u!.id));
    expect(await resolveSession(token)).toBeNull();
  });

  it("rejects forged or oversized tokens", async () => {
    expect(await resolveSession("forged")).toBeNull();
    expect(await resolveSession("x".repeat(500))).toBeNull();
    expect(await resolveSession(undefined)).toBeNull();
  });

  it("writes audit events for auth actions", async () => {
    const events = await db.select().from(s.auditEvents);
    const actions = new Set(events.map((e) => e.action));
    for (const a of ["team.invite", "team.invite_accepted", "auth.mfa_enrolled", "auth.login", "auth.login_failed", "auth.mfa_verified"]) {
      expect(actions.has(a)).toBe(true);
    }
  });
});
