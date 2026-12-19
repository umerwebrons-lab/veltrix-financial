import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import * as s from "@/db/schema";
import type { DB } from "@/db";
import { AuthError, acceptInvitation, beginMfaEnrollment, bootstrapOrganization, changePassword, confirmMfaEnrollment, createInvitation, forgetDevices, listTrustedDevices, login, rememberDevice, resolveSession, verifyMfa } from "@/lib/auth/service";
import { totp } from "@/lib/security/totp";
import { setMemberSuspended } from "@/server/domain/team";

let db: DB, orgId: string;
const PASSWORD = "Synthetic-Pass-123";
type Person = { email: string; userId: string; secret: string; session: string };

async function join(inviteToken: string, email: string): Promise<Person> {
  const { token } = await acceptInvitation({ token: inviteToken, name: email, password: PASSWORD });
  const { secret } = await beginMfaEnrollment(token);
  const r = await confirmMfaEnrollment(token, totp(secret));
  return { email, secret, session: r.token, userId: (await resolveSession(r.token))!.userId };
}
const signIn = (p: Person, deviceToken?: string | null, password = PASSWORD) => login({ email: p.email, password, deviceToken });
const who = (p: Person) => ({ userId: p.userId, email: p.email, organizationId: orgId });
let owner: Person, other: Person;

beforeAll(async () => {
  ({ db } = await createTestDb());
  const boot = await bootstrapOrganization({ name: "Devices", slug: "devices", ownerEmail: "owner@devices.test" });
  orgId = boot.organizationId;
  owner = await join(boot.inviteToken, "owner@devices.test");
  other = await join((await createInvitation({ organizationId: orgId, email: "other@devices.test", role: "supervisor", invitedBy: null })).token, "other@devices.test");
});

describe("remembering a device for 30 days", () => {
  it("skips the code on that device, for that person only, and never the password", async () => {
    const device = await rememberDevice(owner.session, null);
    expect((await signIn(owner)).mfaPending).toBe(true);
    const r = await signIn(owner, device);
    expect(r.mfaPending).toBe(false);
    expect((await resolveSession(r.token))?.mfaPending).toBe(false);
    expect((await signIn(other, device)).mfaPending).toBe(true);
    expect((await signIn(owner, `${device}x`)).mfaPending).toBe(true);
    await expect(signIn(owner, device, "Wrong-Pass-1234")).rejects.toBeInstanceOf(AuthError);
    // Only a hash is stored, and signing in is recorded as what it was.
    const rows = await db.select().from(s.trustedDevices);
    expect(JSON.stringify(rows)).not.toContain(device);
    expect((await db.select().from(s.auditEvents).where(eq(s.auditEvents.action, "auth.device_used")))).toHaveLength(1);
  });

  it("ends after exactly 30 days, however often it's used", async () => {
    const device = await rememberDevice(owner.session, null);
    const [row] = (await listTrustedDevices(owner.userId, device)).filter((d) => d.current);
    expect(Math.round((row!.expiresAt.getTime() - Date.now()) / 86_400_000)).toBe(30);
    await signIn(owner, device);
    const [after] = await db.select().from(s.trustedDevices).where(eq(s.trustedDevices.id, row!.id));
    expect(after!.expiresAt).toEqual(row!.expiresAt);
    await db.update(s.trustedDevices).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(s.trustedDevices.id, row!.id));
    expect((await signIn(owner, device)).mfaPending).toBe(true);
  });

  it("needs a code to have been entered first", async () => {
    const pending = await signIn(owner);
    await expect(rememberDevice(pending.token, null)).rejects.toBeInstanceOf(AuthError);
    const verified = await verifyMfa(pending.token, totp(owner.secret));
    await expect(rememberDevice(verified, null)).resolves.toBeTruthy();
  });

  it("replaces this browser's earlier entry instead of piling up", async () => {
    const first = await rememberDevice(other.session, null), second = await rememberDevice(other.session, first);
    expect(await listTrustedDevices(other.userId, second)).toMatchObject([{ current: true }]);
    expect((await signIn(other, first)).mfaPending).toBe(true);
  });

  it("only your own devices can be removed", async () => {
    const device = await rememberDevice(other.session, null), id = (await listTrustedDevices(other.userId, device)).find((d) => d.current)!.id;
    expect(await forgetDevices(who(owner), id)).toBe(0);
    expect((await signIn(other, device)).mfaPending).toBe(false);
    expect(await forgetDevices(who(other), id)).toBe(1);
    expect((await signIn(other, device)).mfaPending).toBe(true);
    await forgetDevices(who(owner), "all");
    expect(await listTrustedDevices(owner.userId)).toEqual([]);
    expect((await listTrustedDevices(other.userId)).length).toBeGreaterThan(0);
  });

  it("a suspension or a new password ends them all", async () => {
    const theirs = await rememberDevice(other.session, null), mine = await rememberDevice(owner.session, null);
    const actor = { ...who(owner), role: "owner" as const };
    await setMemberSuspended(actor, other.userId, true);
    await setMemberSuspended(actor, other.userId, false);
    expect((await signIn(other, theirs)).mfaPending).toBe(true);
    await changePassword(owner.session, PASSWORD, "Another-Pass-456");
    expect((await signIn(owner, mine, "Another-Pass-456")).mfaPending).toBe(true);
  });
});
