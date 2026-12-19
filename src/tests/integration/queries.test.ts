import { describe, it, expect, beforeAll } from "vitest";
import { createTestDb } from "../helpers/db";
import { makeOrg } from "../helpers/fixtures";
import type { Actor } from "@/server/domain/common";
import { createVendor } from "@/server/domain/vendors";
import { createSubscription } from "@/server/domain/subscriptions";
import { createInvoice, approveInvoice } from "@/server/domain/invoices";
import { recordPayment, verifyPayment } from "@/server/domain/payments";
import { listVendors, getVendorDetail } from "@/server/queries/vendors";
import { listSubscriptions, getSubscriptionDetail } from "@/server/queries/subscriptions";
import { listInvoices, getInvoiceDetail, listAllocatableInvoices } from "@/server/queries/invoices";
import { listPayments, getPaymentDetail } from "@/server/queries/payments";
import { getDashboard } from "@/server/queries/dashboard";
import {
  countPendingApprovals, countSoon, getRenewalDetail, lastRenewalRun, latestApproval, listApprovals, listCalendar, listRenewals, listSubscriptionRenewals, RENEWAL_VIEWS,
} from "@/server/queries/renewals";
import { countUnread, listNotifications } from "@/server/queries/notifications";
import { decideRenewal } from "@/server/domain/renewals";
import { runRenewals } from "@/server/jobs/renewals";
import { addDaysIso, todayInTz } from "@/lib/dates";
import type { SessionContext } from "@/lib/auth/service";

// Exercises the real read queries the pages use (catches SQL that only fails at runtime).
let owner: Actor, approver: Actor;
let vendorId: string, subId: string, invoiceId: string, paymentId: string;

beforeAll(async () => {
  const { db } = await createTestDb();
  const o = await makeOrg(db, ["owner", "approver"]);
  owner = o.actors.owner!; approver = o.actors.approver!;
  vendorId = (await createVendor(owner, { name: "Query Vendor", defaultCurrency: "USD", aliases: ["QV"] })).id;
  subId = (await createSubscription(owner, { vendorId, name: "Seats", status: "active", renewalMode: "auto", billingCycle: "monthly",
    anchorDate: "2026-01-01", billingTimezone: "UTC", noticePeriodDays: 0, amount: "10", currency: "USD" })).id;
  invoiceId = (await createInvoice(owner, { vendorId, subscriptionId: subId, invoiceNumber: "Q-1", invoiceDate: "2026-11-01", dueDate: "2026-11-15", currency: "USD",
    lines: [{ description: "x", quantity: "1", unitAmount: "100" }] })).id;
  await approveInvoice(approver, invoiceId);
  paymentId = (await recordPayment(owner, { vendorId, paymentDate: "2026-11-02", currency: "USD", amount: "30", method: "wire", allocations: [{ invoiceId, amount: "30" }] })).id;
  await verifyPayment(approver, paymentId);
});

describe("page queries", () => {
  it("vendors", async () => {
    const list = await listVendors(owner.organizationId, { q: "qv" });
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ activeSubscriptions: 1, openInvoices: 1 });
    const d = await getVendorDetail(owner.organizationId, vendorId);
    expect(d?.invoices[0]?.balance).toMatch(/^70\.0+$/);
    expect(d?.outstanding[0]?.amount).toMatch(/^70\.0+$/);
    expect(await getVendorDetail((await makeOrgId()), vendorId)).toBeNull();
  });
  it("subscriptions", async () => {
    expect((await listSubscriptions(owner.organizationId, { q: "seats" }))[0]?.amount).toBe("10.000000");
    const d = await getSubscriptionDetail(owner.organizationId, subId);
    expect(d?.invoices).toHaveLength(1);
    expect(d?.currentTerm?.billingCycle).toBe("monthly");
  });
  it("invoices", async () => {
    const unpaid = await listInvoices(owner.organizationId, "2026-12-01", { filter: "overdue" });
    expect(unpaid[0]?.balance).toMatch(/^70\.0+$/);
    const d = await getInvoiceDetail(owner.organizationId, invoiceId);
    expect(d?.allocations).toHaveLength(1);
    expect(d?.lines).toHaveLength(1);
    const alloc = await listAllocatableInvoices(owner.organizationId, vendorId);
    expect(alloc[0]).toMatchObject({ id: invoiceId });
  });
  it("payments", async () => {
    expect((await listPayments(owner.organizationId, { filter: "verified" }))[0]?.allocated).toMatch(/^30\.0+$/);
    const d = await getPaymentDetail(owner.organizationId, paymentId);
    expect(d?.allocations[0]?.invoiceBalance).toMatch(/^70\.0+$/);
    expect(d?.verifiedByName).toBeTruthy();
  });
  it("renewals, approvals and notifications", async () => {
    const org = owner.organizationId, other = await makeOrgId();
    const today = todayInTz("UTC");
    const year = await listRenewals(org, "year", today);
    expect(year.length).toBeGreaterThanOrEqual(12);
    expect(year[0]).toMatchObject({ subscription: "Seats", vendor: "Query Vendor", currency: "USD", invoiceId: null });
    for (const v of RENEWAL_VIEWS) expect(await listRenewals(other, v, today)).toEqual([]);
    expect((await listRenewals(org, "quarter", today)).length).toBeLessThan(year.length);
    expect(await countSoon(org, today)).toBe((await listRenewals(org, "soon", today)).length);
    expect((await listCalendar(org, year[0]!.date, year[0]!.date)).map((r) => r.id)).toEqual([year[0]!.id]);
    expect(await listSubscriptionRenewals(org, subId, today)).toHaveLength(4);

    await decideRenewal(approver, year[0]!.id, { decision: "renew", notes: "ok" });
    expect(await runRenewals(org, today)).toBe("done");
    expect(await lastRenewalRun(org)).toEqual({ at: expect.any(Date), expected: true });
    expect(await lastRenewalRun(other)).toEqual({ at: null, expected: false });
    const d = await getRenewalDetail(org, year[0]!.id);
    expect(d).toMatchObject({ o: { status: "renewed" }, invoice: null, recentInvoices: [{ number: "Q-1" }], decisions: [{ decision: "renew", notes: "ok" }] });
    expect(await getRenewalDetail(other, year[0]!.id)).toBeNull();

    const extra = await recordPayment(owner, { vendorId, paymentDate: "2026-11-03", currency: "USD", amount: "5", method: "wire" });
    expect(await countPendingApprovals(org)).toBe(1);
    expect((await listApprovals(org, "waiting"))[0]).toMatchObject({ type: "payment_verification", resourceId: extra.id, requestedBy: owner.userId, requestedByName: "owner 0" });
    expect((await listApprovals(org, "decided"))[0]).toMatchObject({ status: "approved", resolvedByName: "approver 1" });
    expect((await latestApproval(org, "payment_verification", paymentId))?.status).toBe("approved");
    expect(await listApprovals(other, "waiting")).toEqual([]);
    expect((await listNotifications(org, approver.userId)).map((n) => !!n.readAt)).toEqual([false, true]); // the settled request no longer counts
    expect(await countUnread(org, approver.userId)).toBe(1);
    expect(await listNotifications(other, approver.userId)).toEqual([]);
  });
  it("dashboard keeps counting a confirmed renewal as forecast until it's invoiced", async () => {
    const org = owner.organizationId;
    const [next] = await listSubscriptionRenewals(org, subId, todayInTz("UTC"), 1);
    const d = await getDashboard({ organizationId: org, baseCurrency: "USD", timezone: "UTC" } as SessionContext, addDaysIso(next!.date, -1));
    expect(d.upcoming[0]).toMatchObject({ id: next!.id, status: "renewed" });
    expect(Number(d.position.forecast30)).toBeGreaterThanOrEqual(10);
  });
});

async function makeOrgId() {
  const { db } = await import("@/db");
  return (await makeOrg(db, ["owner"])).orgId;
}
