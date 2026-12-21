import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { makeOrg } from "../helpers/fixtures";
import * as s from "@/db/schema";
import type { DB } from "@/db";
import {
  AuthError, acceptInvitation, beginMfaEnrollment, bootstrapOrganization, confirmMfaEnrollment, createInvitation,
  login, recoveryCodesLeft, renewRecoveryCodes, resolveSession, verifyMfa,
} from "@/lib/auth/service";
import { totp } from "@/lib/security/totp";
import { createVendor } from "@/server/domain/vendors";
import { resetMemberMfa } from "@/server/domain/team";
import { DomainError, type Actor } from "@/server/domain/common";
import { searchEverything } from "@/server/queries/search";

let db: DB;
beforeAll(async () => { ({ db } = await createTestDb()); });

describe("quick search", () => {
  it("finds only the caller's organization, treats % and _ literally, and respects access level", async () => {
    const a = await makeOrg(db, ["owner", "viewer"]), b = await makeOrg(db, ["owner"]);
    const owner = a.actors.owner!, outsider = b.actors.owner!;
    const v = await createVendor(owner, { name: "Northwind 100% Cloud", defaultCurrency: "USD", aliases: [] });
    await createVendor(owner, { name: "Northwind_Mail", defaultCurrency: "USD", aliases: [] });
    await createVendor(outsider, { name: "Northwind Other Org", defaultCurrency: "USD", aliases: [] });
    const [inv] = await db.insert(s.invoices).values({ organizationId: a.orgId, vendorId: v.id, invoiceNumber: "NW-2026-0042", normalizedNumber: "NW20260042", invoiceDate: "2026-11-01", currencyCode: "USD", subtotal: "10.00", totalAmount: "10.00", status: "paid" }).returning();

    const hits = await searchEverything(a.orgId, "owner", "northwind");
    expect(hits.filter((h) => h.kind === "vendor").map((h) => h.title).sort()).toEqual(["Northwind 100% Cloud", "Northwind_Mail"]);
    expect(JSON.stringify(hits)).not.toContain("Other Org");
    expect((await searchEverything(a.orgId, "owner", "100%")).map((h) => h.title)).toContain("Northwind 100% Cloud");
    expect((await searchEverything(a.orgId, "owner", "d_m")).map((h) => h.title)).toEqual(["Northwind_Mail"]);
    expect(await searchEverything(a.orgId, "owner", "%%")).toEqual([]);
    expect((await searchEverything(a.orgId, "owner", "0042")).find((h) => h.kind === "invoice")?.id).toBe(inv!.id);
    // A viewer can't open invoices, so search doesn't show them either.
    expect((await searchEverything(a.orgId, "viewer", "0042")).some((h) => h.kind === "invoice")).toBe(false);
    expect(await searchEverything(a.orgId, "owner", "n")).toEqual([]);
  });
});

const PASSWORD = "Synthetic-Pass-123";
type Person = { email: string; userId: string; secret: string; session: string; codes: string[] };
async function join(inviteToken: string, email: string): Promise<Person> {
  const { token } = await acceptInvitation({ token: inviteToken, name: email, password: PASSWORD });
  const { secret } = await beginMfaEnrollment(token);
  const r = await confirmMfaEnrollment(token, totp(secret));
  return { email, secret, session: r.token, codes: r.recoveryCodes, userId: (await resolveSession(r.token))!.userId };
}

describe("two-step recovery", () => {
  let orgId: string, owner: Person, admin: Person, staff: Person;
  const as = (p: Person, role: Actor["role"]): Actor => ({ userId: p.userId, email: p.email, organizationId: orgId, role });
  beforeAll(async () => {
    const boot = await bootstrapOrganization({ name: "Recovery", slug: "recovery", ownerEmail: "owner@recovery.test" });
    orgId = boot.organizationId;
    owner = await join(boot.inviteToken, "owner@recovery.test");
    admin = await join((await createInvitation({ organizationId: orgId, email: "admin@recovery.test", role: "finance_admin", invitedBy: null })).token, "admin@recovery.test");
    staff = await join((await createInvitation({ organizationId: orgId, email: "staff@recovery.test", role: "supervisor", invitedBy: null })).token, "staff@recovery.test");
  });

  it("renews your own recovery codes only with a current app code; the old ones stop working", async () => {
    expect(await recoveryCodesLeft(staff.userId)).toBe(10);
    await expect(renewRecoveryCodes(staff.session, staff.codes[0]!)).rejects.toBeInstanceOf(AuthError);
    const fresh = await renewRecoveryCodes(staff.session, totp(staff.secret));
    expect(fresh).toHaveLength(10);
    expect(fresh).not.toContain(staff.codes[0]);
    const pending = await login({ email: staff.email, password: PASSWORD });
    await expect(verifyMfa(pending.token, staff.codes[1]!)).rejects.toBeInstanceOf(AuthError);
    await verifyMfa(pending.token, fresh[0]!);
    expect(await recoveryCodesLeft(staff.userId)).toBe(9);
    expect(await db.select().from(s.auditEvents).where(eq(s.auditEvents.action, "auth.recovery_codes_renewed"))).toHaveLength(1);
  });

  it("an admin resets a teammate's two-step: sessions end, setup starts again at next sign-in", async () => {
    await expect(resetMemberMfa(as(admin, "finance_admin"), admin.userId)).rejects.toBeInstanceOf(DomainError);
    await expect(resetMemberMfa(as(admin, "finance_admin"), owner.userId)).rejects.toSatisfy((e: unknown) => e instanceof DomainError && e.code === "forbidden");
    await expect(resetMemberMfa(as(staff, "supervisor"), admin.userId)).rejects.toBeInstanceOf(DomainError);

    await resetMemberMfa(as(admin, "finance_admin"), staff.userId);
    expect(await resolveSession(staff.session)).toBeNull();
    const [u] = await db.select().from(s.users).where(eq(s.users.id, staff.userId));
    expect(u!.mfaEnabled).toBe(false);
    expect(u!.mfaSecretEnc).toBeNull();
    expect(await recoveryCodesLeft(staff.userId)).toBe(0);
    // The password still matters; then they must enroll again.
    await expect(login({ email: staff.email, password: "Wrong-Pass-1234" })).rejects.toBeInstanceOf(AuthError);
    const again = await login({ email: staff.email, password: PASSWORD });
    expect((await resolveSession(again.token))?.mfaPending).toBe(true);
    // Nothing left to reset now.
    await expect(resetMemberMfa(as(admin, "finance_admin"), staff.userId)).rejects.toSatisfy((e: unknown) => e instanceof DomainError && e.code === "conflict");
    expect(await db.select().from(s.auditEvents).where(eq(s.auditEvents.action, "team.mfa_reset"))).toHaveLength(1);
    // A super admin may reset an administrator.
    await resetMemberMfa(as(owner, "owner"), admin.userId);
  });
});
