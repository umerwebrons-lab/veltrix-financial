import { describe, it, expect, beforeAll } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { makeOrg } from "../helpers/fixtures";
import * as s from "@/db/schema";
import type { DB } from "@/db";
import { addDaysIso, todayInTz } from "@/lib/dates";
import { DomainError, type Actor } from "@/server/domain/common";
import { createVendor, updateVendor, addVendorAlias, matchVendor, normalizeVendorName, setVendorArchived } from "@/server/domain/vendors";
import { createReference, setReferenceArchived } from "@/server/domain/reference";
import {
  createSubscription, changePrice, changeTerms, changeLifecycle, getPriceHistory, getCurrentTermsAndPrice, cycleInterval,
  type CreateSubscriptionInput,
} from "@/server/domain/subscriptions";
import { inviteMember, changeMemberRole, setMemberSuspended, listOpenInvitations, revokeInvitation } from "@/server/domain/team";
import { updateOrganizationSettings, getOrganizationSettings } from "@/server/domain/settings";
import { createInvoice } from "@/server/domain/invoices";

let db: DB;
let A: Record<string, Actor>;
const err = (code: DomainError["code"]) => (e: unknown) => e instanceof DomainError && e.code === code;

beforeAll(async () => {
  ({ db } = await createTestDb());
  A = (await makeOrg(db, ["owner", "finance_admin", "finance_operator", "viewer", "auditor"])).actors;
});

describe("vendors", () => {
  it("normalizes names for duplicate detection", () => {
    expect(normalizeVendorName("Figma, Inc.")).toBe("figma");
    expect(normalizeVendorName("The Acme Co.")).toBe("acme");
    expect(normalizeVendorName("Procter & Gamble LLC")).toBe("procter and gamble");
    expect(normalizeVendorName("Café Ltd")).toBe("cafe");
  });

  it("blocks duplicates by normalized name and alias; matches via alias", async () => {
    const { id } = await createVendor(A.finance_operator!, { name: "Amazon Web Services, Inc.", defaultCurrency: "usd", aliases: ["AWS"] });
    await expect(createVendor(A.finance_operator!, { name: "amazon web services", defaultCurrency: "USD" })).rejects.toSatisfy(err("duplicate"));
    await expect(createVendor(A.finance_operator!, { name: "AWS", defaultCurrency: "USD" })).rejects.toSatisfy(err("duplicate"));
    expect((await matchVendor(A.owner!.organizationId, "aws"))?.id).toBe(id);
    await addVendorAlias(A.finance_operator!, id, "Amazon AWS EMEA");
    expect((await matchVendor(A.owner!.organizationId, "AMAZON AWS EMEA SARL"))).toBeNull(); // exact only; suffix sarl not stripped
    expect((await matchVendor(A.owner!.organizationId, "Amazon AWS EMEA"))?.id).toBe(id);
    const [v] = await db.select().from(s.vendors).where(eq(s.vendors.id, id));
    expect(v!.defaultCurrency).toBe("USD");
  });

  it("validates input and permissions", async () => {
    await expect(createVendor(A.viewer!, { name: "X", defaultCurrency: "USD" })).rejects.toSatisfy(err("forbidden"));
    await expect(createVendor(A.finance_operator!, { name: "  ", defaultCurrency: "USD" })).rejects.toSatisfy(err("invalid"));
    await expect(createVendor(A.finance_operator!, { name: "Bad Cur", defaultCurrency: "ZZZ" })).rejects.toSatisfy(err("invalid"));
    await expect(createVendor(A.finance_operator!, { name: "Bad Mail", defaultCurrency: "USD", billingEmail: "nope" })).rejects.toSatisfy(err("invalid"));
  });

  it("archived vendors can be renamed but not reused as a duplicate name", async () => {
    const { id } = await createVendor(A.finance_operator!, { name: "Slackish", defaultCurrency: "USD" });
    await setVendorArchived(A.finance_operator!, id, true);
    await expect(createVendor(A.finance_operator!, { name: "Slackish", defaultCurrency: "USD" })).rejects.toSatisfy(err("duplicate"));
    await updateVendor(A.finance_operator!, id, { name: "Slackish Legacy", defaultCurrency: "USD" });
  });
});

describe("reference data", () => {
  it("creates categories and rejects duplicates and archived references", async () => {
    const { id } = await createReference(A.finance_operator!, "category", { name: "Engineering tools" });
    await expect(createReference(A.finance_operator!, "category", { name: "Engineering tools" })).rejects.toSatisfy(err("duplicate"));
    await setReferenceArchived(A.finance_operator!, "category", id, true);
  });
});

describe("subscriptions", () => {
  let vendorId: string;
  const base = (): CreateSubscriptionInput => ({
    vendorId, name: "Design seats", status: "active", renewalMode: "auto", billingCycle: "monthly", anchorDate: "2026-01-15",
    billingTimezone: "America/New_York", noticePeriodDays: 30, amount: "120.00", currency: "USD",
  });
  beforeAll(async () => {
    vendorId = (await createVendor(A.finance_operator!, { name: "Figma", defaultCurrency: "USD" })).id;
  });

  it("maps billing cycles to intervals", () => {
    expect(cycleInterval("quarterly")).toEqual({ unit: "month", count: 3 });
    expect(cycleInterval("semiannual")).toEqual({ unit: "month", count: 6 });
    expect(cycleInterval("custom", { unit: "week", count: 2 })).toEqual({ unit: "week", count: 2 });
    expect(() => cycleInterval("custom", { unit: "day", count: 0 })).toThrow(DomainError);
  });

  it("creates subscription + open term + open price atomically", async () => {
    const { id } = await createSubscription(A.finance_operator!, base());
    const { term, price } = await getCurrentTermsAndPrice(A.owner!.organizationId, id);
    expect(term?.intervalUnit).toBe("month");
    expect(term?.billingTimezone).toBe("America/New_York");
    expect(price?.amount).toBe("120.000000");
    // invalid vendor → nothing persisted
    const before = (await db.select().from(s.subscriptions)).length;
    await expect(createSubscription(A.finance_operator!, { ...base(), vendorId: crypto.randomUUID() })).rejects.toSatisfy(err("invalid"));
    await expect(createSubscription(A.finance_operator!, { ...base(), billingTimezone: "Mars/Olympus" })).rejects.toSatisfy(err("invalid"));
    await expect(createSubscription(A.finance_operator!, { ...base(), status: "trial" })).rejects.toSatisfy(err("invalid"));
    await expect(createSubscription(A.finance_operator!, { ...base(), amount: "-1" })).rejects.toSatisfy(err("invalid"));
    expect((await db.select().from(s.subscriptions)).length).toBe(before);
  });

  it("replaces a price that hasn't started, and keeps it in the history", async () => {
    const start = addDaysIso(todayInTz("UTC"), 20), dayBefore = addDaysIso(start, -1);
    const { id } = await createSubscription(A.finance_operator!, { ...base(), anchorDate: start });
    await changePrice(A.finance_operator!, id, { amount: "90", currency: "USD", effectiveFrom: start, reason: "Agreed before signing" });
    expect((await getPriceHistory(A.owner!.organizationId, id)).map((h) => [h.amount, h.effectiveFrom, h.effectiveTo])).toEqual([
      ["90.000000", start, null],
      ["120.000000", start, dayBefore],
    ]);
    const due = await db.select().from(s.renewalOccurrences).where(eq(s.renewalOccurrences.subscriptionId, id));
    expect(due.length).toBeGreaterThan(5);
    expect(new Set(due.map((o) => o.expectedAmount))).toEqual(new Set(["90.000000"]));
  });

  it("keeps price history without overlaps and flags increases", async () => {
    const { id } = await createSubscription(A.finance_operator!, base());
    await expect(changePrice(A.finance_operator!, id, { amount: "150", currency: "USD", effectiveFrom: "2026-01-15" })).rejects.toSatisfy(err("invalid"));
    await expect(changePrice(A.finance_operator!, id, { amount: "120", currency: "USD", effectiveFrom: "2026-06-01" })).rejects.toSatisfy(err("invalid"));
    expect(await changePrice(A.finance_operator!, id, { amount: "150", currency: "USD", effectiveFrom: "2026-06-01", reason: "List price change" })).toEqual({ increased: true });
    expect(await changePrice(A.finance_operator!, id, { amount: "99.5", currency: "USD", effectiveFrom: "2026-09-01" })).toEqual({ increased: false });
    const hist = await getPriceHistory(A.owner!.organizationId, id);
    expect(hist.map((h) => [h.amount, h.effectiveFrom, h.effectiveTo])).toEqual([
      ["99.500000", "2026-09-01", null],
      ["150.000000", "2026-06-01", "2026-08-31"],
      ["120.000000", "2026-01-15", "2026-05-31"],
    ]);
    // Another org can't read it.
    const other = await makeOrg(db, ["owner"]);
    expect(await getPriceHistory(other.orgId, id)).toEqual([]);
  });

  it("versions terms", async () => {
    const { id } = await createSubscription(A.finance_operator!, base());
    await changeTerms(A.finance_operator!, id, { billingCycle: "annual", anchorDate: "2027-01-15", billingTimezone: "UTC", noticePeriodDays: 60, effectiveFrom: "2027-01-15" });
    const terms = await db.select().from(s.subscriptionTerms).where(eq(s.subscriptionTerms.subscriptionId, id));
    expect(terms).toHaveLength(2);
    expect(terms.find((t) => t.effectiveTo === null)?.intervalUnit).toBe("year");
  });

  it("enforces lifecycle transitions", async () => {
    const { id } = await createSubscription(A.finance_operator!, base());
    await expect(changeLifecycle(A.finance_operator!, id, { type: "archive" })).rejects.toSatisfy(err("conflict"));
    await expect(changeLifecycle(A.finance_operator!, id, { type: "resume" })).rejects.toSatisfy(err("conflict"));
    await changeLifecycle(A.finance_operator!, id, { type: "pause", resumeDate: "2026-12-01" });
    await changeLifecycle(A.finance_operator!, id, { type: "resume" });
    await changeLifecycle(A.finance_operator!, id, { type: "cancel", effectiveDate: "2026-12-31", reason: "Consolidating tools" });
    await expect(changePrice(A.finance_operator!, id, { amount: "1", currency: "USD", effectiveFrom: "2027-01-01" })).rejects.toSatisfy(err("conflict"));
    await changeLifecycle(A.finance_operator!, id, { type: "archive" });
    await changeLifecycle(A.finance_operator!, id, { type: "restore" });
    const [row] = await db.select().from(s.subscriptions).where(eq(s.subscriptions.id, id));
    expect(row!.status).toBe("cancelled");
    expect(row!.cancellationEffectiveDate).toBe("2026-12-31");
    await expect(changeLifecycle(A.viewer!, id, { type: "reactivate" })).rejects.toSatisfy(err("forbidden"));
  });

  it("won't archive a vendor that still has live subscriptions", async () => {
    await createSubscription(A.finance_operator!, base());
    await expect(setVendorArchived(A.finance_operator!, vendorId, true)).rejects.toSatisfy(err("conflict"));
  });

  it("rejects an owner who isn't an active member", async () => {
    const other = await makeOrg(db, ["owner"]);
    await expect(createSubscription(A.finance_operator!, { ...base(), ownerId: other.actors.owner!.userId })).rejects.toSatisfy(err("invalid"));
  });
});

describe("team", () => {
  it("invites with assignable roles only", async () => {
    await expect(inviteMember(A.finance_operator!, { email: "x@y.test", role: "viewer" })).rejects.toSatisfy(err("forbidden"));
    await expect(inviteMember(A.finance_admin!, { email: "x@y.test", role: "owner" })).rejects.toSatisfy(err("forbidden"));
    await expect(inviteMember(A.finance_admin!, { email: "not-an-email", role: "viewer" })).rejects.toSatisfy(err("invalid"));
    await expect(inviteMember(A.finance_admin!, { email: A.viewer!.email, role: "viewer" })).rejects.toSatisfy(err("duplicate"));
    const { token, invitationId } = await inviteMember(A.finance_admin!, { email: "New.Person@Example.test", role: "approver" });
    expect(token.length).toBeGreaterThan(30);
    const open = await listOpenInvitations(A.owner!.organizationId);
    expect(open.find((i) => i.id === invitationId)?.email).toBe("new.person@example.test");
    await revokeInvitation(A.finance_admin!, invitationId);
    expect((await listOpenInvitations(A.owner!.organizationId)).find((i) => i.id === invitationId)).toBeUndefined();
  });

  it("protects the last owner and owners from non-owners", async () => {
    await expect(changeMemberRole(A.owner!, A.owner!.userId, "viewer")).rejects.toSatisfy(err("conflict"));
    await expect(changeMemberRole(A.finance_admin!, A.owner!.userId, "viewer")).rejects.toSatisfy(err("forbidden"));
    await expect(setMemberSuspended(A.owner!, A.owner!.userId, true)).rejects.toSatisfy(err("conflict"));
    await changeMemberRole(A.owner!, A.viewer!.userId, "auditor");
    await setMemberSuspended(A.finance_admin!, A.viewer!.userId, true);
    const [m] = await db.select().from(s.memberships).where(eq(s.memberships.userId, A.viewer!.userId));
    expect(m).toMatchObject({ role: "auditor", status: "suspended" });
    await setMemberSuspended(A.finance_admin!, A.viewer!.userId, false);
  });
});

describe("settings", () => {
  it("is owner-only and locks base currency once money exists", async () => {
    const o = await makeOrg(db, ["owner", "finance_admin", "finance_operator", "approver"]);
    const owner = o.actors.owner!;
    await expect(updateOrganizationSettings(o.actors.finance_admin!, { name: "X", baseCurrency: "USD", timezone: "UTC", requireMfa: true, invoicesArrivePaid: true })).rejects.toSatisfy(err("forbidden"));
    await updateOrganizationSettings(owner, { name: "Renamed", baseCurrency: "EUR", timezone: "Europe/Berlin", requireMfa: true, invoicesArrivePaid: true });
    expect((await getOrganizationSettings(owner)).baseCurrencyLocked).toBe(false);
    const v = await createVendor(owner, { name: "Vendor", defaultCurrency: "EUR" });
    await createInvoice(o.actors.finance_operator!, { vendorId: v.id, invoiceNumber: "1", invoiceDate: "2026-11-01", currency: "EUR", lines: [{ description: "x", quantity: "1", unitAmount: "1" }] });
    expect((await getOrganizationSettings(owner)).baseCurrencyLocked).toBe(true);
    await expect(updateOrganizationSettings(owner, { name: "Renamed", baseCurrency: "USD", timezone: "UTC", requireMfa: true, invoicesArrivePaid: true })).rejects.toSatisfy(err("conflict"));
    await expect(updateOrganizationSettings(owner, { name: "Renamed", baseCurrency: "EUR", timezone: "Nowhere/Land", requireMfa: true, invoicesArrivePaid: true })).rejects.toSatisfy(err("invalid"));
  });
});
