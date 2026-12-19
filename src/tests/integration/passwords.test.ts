import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { smtpSink } from "../helpers/smtp";
import * as s from "@/db/schema";
import type { DB } from "@/db";
import { acceptInvitation, bootstrapOrganization, changePassword, createInvitation, isResetTokenValid, login, requestPasswordReset, resetPassword, resolveSession, RESET_TTL_MS } from "@/lib/auth/service";
import { resetMail, setMailer } from "@/lib/mailer";
import { inviteMember, setMemberSuspended } from "@/server/domain/team";
import type { Actor } from "@/server/domain/common";

let db: DB, owner: Actor;
const FIRST = "Synthetic-Pass-123", SECOND = "Another-Pass-456", THIRD = "Third-Pass-78910";

beforeAll(async () => {
  ({ db } = await createTestDb());
  const boot = await bootstrapOrganization({ name: "Pass & Co", slug: "pass", ownerEmail: "owner@pass.test" });
  // Two-step verification has its own tests; here it would only be in the way.
  await db.update(s.organizations).set({ requireMfa: false });
  const { token } = await acceptInvitation({ token: boot.inviteToken, name: "Owner", password: FIRST });
  owner = { userId: (await resolveSession(token))!.userId, email: "owner@pass.test", organizationId: boot.organizationId, role: "owner" };
});
afterEach(async () => { vi.useRealTimers(); vi.unstubAllEnvs(); setMailer(undefined); await db.delete(s.rateLimits); });

const member = async (email: string) => {
  const { token } = await acceptInvitation({ token: (await createInvitation({ organizationId: owner.organizationId, email, role: "viewer", invitedBy: null })).token, name: "Member", password: FIRST });
  return { session: token, userId: (await resolveSession(token))!.userId };
};

describe("changing your own password", () => {
  it("needs the current one and a good new one, then ends every other session", async () => {
    const { session, userId } = await member("change@pass.test");
    const elsewhere = (await login({ email: "change@pass.test", password: FIRST })).token;
    await expect(changePassword(session, "Wrong-Pass-1234", SECOND)).rejects.toThrow(/Current password/);
    await expect(changePassword(session, FIRST, "short")).rejects.toThrow();
    await expect(changePassword(session, FIRST, FIRST)).rejects.toThrow(/aren't using now/);
    expect(await resolveSession(elsewhere)).not.toBeNull();
    const fresh = await changePassword(session, FIRST, SECOND);
    expect((await resolveSession(fresh))?.userId).toBe(userId);
    expect(await resolveSession(session)).toBeNull();
    expect(await resolveSession(elsewhere)).toBeNull();
    await expect(login({ email: "change@pass.test", password: FIRST })).rejects.toThrow(/Invalid/);
    await login({ email: "change@pass.test", password: SECOND });
  });
  it("can't be used to guess the current password", async () => {
    const { session } = await member("guess@pass.test");
    for (let i = 0; i < 10; i++) await expect(changePassword(session, `Wrong-Pass-${i}000`, SECOND)).rejects.toThrow(/Current password/);
    await expect(changePassword(session, FIRST, SECOND)).rejects.toThrow(/Too many/);
  });
});

describe("a forgotten password", () => {
  it("the link works once, unlocks the account and cancels the other links", async () => {
    const { session } = await member("forgot@pass.test");
    for (let i = 0; i < 5; i++) await login({ email: "forgot@pass.test", password: "Wrong-Pass-1234" }).catch(() => {});
    await expect(login({ email: "forgot@pass.test", password: FIRST })).rejects.toThrow(/locked/);
    const a = (await requestPasswordReset(" Forgot@Pass.test "))!, b = (await requestPasswordReset("forgot@pass.test"))!;
    expect(a.email).toBe("forgot@pass.test");
    expect(JSON.stringify(await db.select().from(s.passwordResets))).not.toContain(a.token);
    await expect(resetPassword(a.token, "short")).rejects.toThrow();
    expect(await isResetTokenValid(a.token)).toBe(true); // a weak password doesn't waste the link
    const twice = await Promise.allSettled([resetPassword(a.token, SECOND), resetPassword(a.token, THIRD)]);
    expect(twice.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    await expect(resetPassword(b.token, THIRD)).rejects.toThrow(/expired or was already used/);
    expect(await resolveSession(session)).toBeNull();
    await login({ email: "forgot@pass.test", password: twice[0]!.status === "fulfilled" ? SECOND : THIRD });
  });
  it("the link stops working after an hour", async () => {
    await member("late@pass.test");
    const { token } = (await requestPasswordReset("late@pass.test"))!;
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + RESET_TTL_MS + 1000 });
    expect(await isResetTokenValid(token)).toBe(false);
    await expect(resetPassword(token, SECOND)).rejects.toThrow(/expired/);
  });
  it("gives nothing to strangers or suspended people, and at most 3 links in 15 minutes", async () => {
    const { userId } = await member("paused@pass.test");
    await setMemberSuspended(owner, userId, true);
    expect(await requestPasswordReset("paused@pass.test")).toBeNull();
    expect(await requestPasswordReset("nobody@pass.test")).toBeNull();
    const got = [];
    for (let i = 0; i < 4; i++) got.push(await requestPasswordReset("owner@pass.test"));
    expect(got.map(Boolean)).toEqual([true, true, true, false]);
    for (const t of ["", "nope", "x".repeat(500)]) expect(await isResetTokenValid(t)).toBe(false);
  });
});

describe("e-mail", () => {
  it("sends invitations through a real SMTP connection, with a link that works", async () => {
    const sink = await smtpSink();
    try {
      vi.stubEnv("SMTP_URL", sink.url); vi.stubEnv("APP_URL", "https://money.example.test/"); vi.stubEnv("EMAIL_FROM", "Veltrix <no-reply@example.test>");
      const r = await inviteMember(owner, { email: "New@pass.test", role: "viewer" });
      expect(r.email).toBe("sent");
      expect(sink.messages).toHaveLength(1);
      const m = sink.messages[0]!;
      expect(m.to).toBe("new@pass.test");
      expect(m.text).toContain(`https://money.example.test/invite/${r.token}`);
      expect(m.text).toContain("https://money.example.test/brand/icon-192.png");
      expect(m.text).toContain("Pass &amp; Co"); // names are escaped in the HTML part
      await acceptInvitation({ token: r.token, name: "New", password: FIRST });
    } finally { await sink.close(); }
  });
  it("keeps the invitation when the mail server is down or missing", async () => {
    setMailer({ async send() { throw new Error("connection refused"); } });
    const failed = await inviteMember(owner, { email: "down@pass.test", role: "viewer" });
    expect(failed.email).toBe("failed");
    setMailer(null);
    const off = await inviteMember(owner, { email: "off@pass.test", role: "viewer" });
    expect(off.email).toBe("off");
    expect((await db.select().from(s.invitations).where(eq(s.invitations.id, failed.invitationId)))[0]!.revokedAt).toBeNull();
  });
  it("reset links point at the configured address", () => {
    vi.stubEnv("APP_URL", "https://money.example.test");
    expect(resetMail({ to: "a@b.test", token: "abc" }).text).toContain("https://money.example.test/reset-password/abc");
  });
});
