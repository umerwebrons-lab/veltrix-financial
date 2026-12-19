import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, asc, eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { makeOrg } from "../helpers/fixtures";
import type { DB } from "@/db";
import * as s from "@/db/schema";
import type { Actor } from "@/server/domain/common";
import { createVendor } from "@/server/domain/vendors";
import { createSubscription, changePrice, changeTerms, changeLifecycle, updateSubscriptionDetails, type CreateSubscriptionInput } from "@/server/domain/subscriptions";
import { approveInvoice, createInvoice, requestInvoiceApproval, updateDraftInvoice, voidInvoice, type InvoiceInput } from "@/server/domain/invoices";
import { recordPayment, verifyPayment } from "@/server/domain/payments";
import { decideRenewal } from "@/server/domain/renewals";
import { decideApproval } from "@/server/domain/approvals";
import { markAllRead, openNotification } from "@/server/domain/notifications";
import { syncRenewals } from "@/server/renewals/sync";
import { dueRenewalRuns, runRenewals } from "@/server/jobs/renewals";
import { MAX_ATTEMPTS, runJob } from "@/server/jobs/runner";
import { deliverQueuedEmails } from "@/server/jobs/email";
import { notificationMail, setMailer, type Mail } from "@/lib/mailer";
import { notify } from "@/server/notify";

const NOW = new Date("2026-12-19T09:00:00Z");
let db: DB, org: string;
let owner: Actor, admin: Actor, operator: Actor, approver: Actor, manager: Actor, viewer: Actor;
let vendorId: string;

const setNow = (iso: string) => vi.setSystemTime(new Date(iso));
const subInput = (o: Partial<CreateSubscriptionInput> = {}): CreateSubscriptionInput => ({
  vendorId, name: "Atlas CRM", renewalMode: "auto", status: "active", amount: "100.00", currency: "USD", billingCycle: "monthly",
  anchorDate: "2026-12-26", billingTimezone: "UTC", noticePeriodDays: 3, ...o,
});
const invoiceInput = (o: Partial<InvoiceInput> = {}): InvoiceInput => ({
  vendorId, invoiceNumber: `N-${Math.random().toString(36).slice(2, 9)}`, invoiceDate: "2026-12-19", currency: "USD",
  lines: [{ description: "Seats", quantity: "1", unitAmount: "100.00" }], ...o,
});
const occ = (subscriptionId: string) => db.select().from(s.renewalOccurrences).where(eq(s.renewalOccurrences.subscriptionId, subscriptionId)).orderBy(asc(s.renewalOccurrences.scheduledDate));
const pending = (resourceId: string) => db.select().from(s.approvalRequests).where(and(eq(s.approvalRequests.resourceId, resourceId), eq(s.approvalRequests.status, "pending")));
const inbox = (a: Actor) => db.select().from(s.notifications).where(eq(s.notifications.userId, a.userId)).orderBy(asc(s.notifications.createdAt));
const status = async (id: string) => (await db.select().from(s.renewalOccurrences).where(eq(s.renewalOccurrences.id, id)))[0]?.status;

beforeAll(async () => { ({ db } = await createTestDb()); });
beforeEach(async () => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  const o = await makeOrg(db, ["owner", "finance_admin", "finance_operator", "approver", "department_manager", "viewer"]);
  org = o.orgId;
  ({ owner, finance_admin: admin, finance_operator: operator, approver, department_manager: manager, viewer } = o.actors as Record<string, Actor> as never);
  vendorId = (await createVendor(owner, { name: "Northwind Cloud", defaultCurrency: "USD" })).id;
  setMailer(undefined);
});
afterAll(() => { vi.useRealTimers(); setMailer(undefined); });

describe("schedule", () => {
  it("schedules a new subscription 400 days ahead and repeats safely", async () => {
    const { id } = await createSubscription(operator, subInput());
    const rows = await occ(id);
    expect(rows).toHaveLength(13);
    expect(rows[0]).toMatchObject({ scheduledDate: "2026-12-26", periodStart: "2026-12-26", periodEnd: "2027-01-25", noticeDeadline: "2026-12-23", status: "scheduled", currencyCode: "USD" });
    expect(await syncRenewals(db, org, id)).toEqual({ added: 0, updated: 0, removed: 0 });
    expect((await occ(id)).map((r) => r.id)).toEqual(rows.map((r) => r.id));
  });

  it("applies a price change only from the date it takes effect", async () => {
    const { id } = await createSubscription(operator, subInput());
    await changePrice(operator, id, { amount: "120.00", currency: "USD", effectiveFrom: "2027-02-01" });
    expect((await occ(id)).slice(0, 4).map((r) => Number(r.expectedAmount))).toEqual([100, 100, 120, 120]);
  });

  it("replaces the forecast when terms change, but keeps decisions on record", async () => {
    const { id } = await createSubscription(operator, subInput());
    const [, second, third] = await occ(id);
    await decideRenewal(approver, third!.id, { decision: "renew" });
    await changeTerms(operator, id, { billingCycle: "annual", anchorDate: "2027-01-10", billingTimezone: "UTC", noticePeriodDays: 30, effectiveFrom: "2027-01-01" });
    const rows = await occ(id);
    expect(rows.map((r) => [r.scheduledDate, r.status])).toEqual([["2026-12-26", "scheduled"], ["2027-01-10", "scheduled"], ["2027-02-26", "skipped"], ["2028-01-10", "scheduled"]]);
    expect(rows.some((r) => r.id === second!.id)).toBe(false);
  });

  it("follows pause, resume, cancel and reactivate", async () => {
    const { id } = await createSubscription(operator, subInput());
    const all = async () => new Set((await occ(id)).map((r) => r.status));
    await changeLifecycle(operator, id, { type: "pause", resumeDate: "2027-02-01" });
    expect((await occ(id)).slice(0, 3).map((r) => r.status)).toEqual(["skipped", "skipped", "scheduled"]);
    await changeLifecycle(operator, id, { type: "resume" });
    expect(await all()).toEqual(new Set(["scheduled"]));
    await changeLifecycle(operator, id, { type: "cancel", effectiveDate: "2027-01-25" });
    expect((await occ(id)).slice(0, 3).map((r) => r.status)).toEqual(["scheduled", "cancelled", "cancelled"]);
    await changeLifecycle(operator, id, { type: "reactivate" });
    expect(await all()).toEqual(new Set(["scheduled"]));
    expect(await occ(id)).toHaveLength(13);
  });
});

describe("approval before renewal", () => {
  it("opens one request when the decision window starts, and tells the people who can decide", async () => {
    const { id } = await createSubscription(operator, subInput({ renewalMode: "manual_approval" }));
    const [first, second] = await occ(id);
    expect([first!.status, second!.status]).toEqual(["awaiting_approval", "scheduled"]); // deadline is 4 days away, window is 7
    await syncRenewals(db, org, id);
    const open = await pending(first!.id);
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ type: "renewal", requestedBy: null, title: "Atlas CRM renewal on 26 Dec 2026" });
    for (const a of [owner, admin, approver]) expect((await inbox(a)).filter((n) => n.type === "approval")).toHaveLength(1);
    for (const a of [operator, viewer, manager]) expect(await inbox(a)).toHaveLength(0);
  });

  it("drops the request when approval is no longer required or the subscription ends", async () => {
    const { id } = await createSubscription(operator, subInput({ renewalMode: "manual_approval" }));
    const [first] = await occ(id);
    await updateSubscriptionDetails(operator, id, { vendorId, name: "Atlas CRM", renewalMode: "auto" });
    expect(await pending(first!.id)).toHaveLength(0);
    expect(await status(first!.id)).toBe("scheduled");
    await updateSubscriptionDetails(operator, id, { vendorId, name: "Atlas CRM", renewalMode: "manual_approval" });
    expect(await pending(first!.id)).toHaveLength(1);
    await changeLifecycle(operator, id, { type: "cancel", effectiveDate: "2026-12-20" });
    expect(await pending(first!.id)).toHaveLength(0);
  });

  it("is decided from the queue", async () => {
    const { id } = await createSubscription(operator, subInput({ renewalMode: "manual_approval" }));
    const [first] = await occ(id);
    const [req] = await pending(first!.id);
    await decideApproval(approver, req!.id, "approve", "Still used daily");
    expect(await status(first!.id)).toBe("renewed");
    const [done] = await db.select().from(s.approvalRequests).where(eq(s.approvalRequests.id, req!.id));
    expect(done).toMatchObject({ status: "approved", resolvedBy: approver.userId, resolutionNote: "Still used daily" });
    await expect(decideApproval(approver, req!.id, "approve")).rejects.toThrow(/already been decided/);
  });
});

describe("decisions", () => {
  it("cancelling ends the subscription the day before the billing date and closes the request as declined", async () => {
    const { id } = await createSubscription(operator, subInput({ renewalMode: "manual_approval" }));
    const [first, second] = await occ(id);
    const [req] = await pending(first!.id);
    await decideRenewal(manager, first!.id, { decision: "cancel", notes: "Replaced" });
    const [sub] = await db.select().from(s.subscriptions).where(eq(s.subscriptions.id, id));
    expect(sub).toMatchObject({ status: "cancelled", cancellationEffectiveDate: "2026-12-25" });
    expect([await status(first!.id), await status(second!.id)]).toEqual(["cancelled", "cancelled"]);
    expect((await db.select().from(s.approvalRequests).where(eq(s.approvalRequests.id, req!.id)))[0]).toMatchObject({ status: "rejected", resolvedBy: manager.userId });
    expect((await inbox(admin)).at(-1)).toMatchObject({ title: "Atlas CRM won't be renewed", body: expect.stringContaining("Veltrix doesn't do this for you") });
  });

  it("a new price applies from that billing date on and is kept in the price history", async () => {
    const { id } = await createSubscription(operator, subInput());
    const [first, second, third] = await occ(id);
    await decideRenewal(approver, second!.id, { decision: "renegotiate", newAmount: "90", notes: "Loyalty discount" });
    expect((await occ(id)).slice(0, 3).map((r) => [r.id, Number(r.expectedAmount), r.status])).toEqual([
      [first!.id, 100, "scheduled"], [second!.id, 90, "renewed"], [third!.id, 90, "scheduled"],
    ]);
    const [d] = await db.select().from(s.renewalDecisions).where(eq(s.renewalDecisions.occurrenceId, second!.id));
    expect(Number(d!.newAmount)).toBe(90);
    await expect(decideRenewal(approver, third!.id, { decision: "renegotiate", newAmount: "90" })).rejects.toThrow(/current price/);
    expect(await status(third!.id)).toBe("scheduled"); // nothing half-saved
    expect(await db.select().from(s.renewalDecisions).where(eq(s.renewalDecisions.occurrenceId, third!.id))).toHaveLength(0);
  });

  it("can be put off, confirmed, and changed to a cancellation before the date", async () => {
    const { id } = await createSubscription(operator, subInput());
    const [, second] = await occ(id);
    await expect(decideRenewal(approver, second!.id, { decision: "defer", deferToDate: "2027-01-26" })).rejects.toThrow(/before the renewal/);
    await expect(decideRenewal(approver, second!.id, { decision: "defer", deferToDate: "2026-12-19" })).rejects.toThrow(/later day/);
    await decideRenewal(approver, second!.id, { decision: "defer", deferToDate: "2026-12-28" });
    expect(await status(second!.id)).toBe("scheduled");
    await decideRenewal(approver, second!.id, { decision: "renew" });
    await expect(decideRenewal(approver, second!.id, { decision: "renew" })).rejects.toThrow(/already confirmed/);
    await decideRenewal(approver, second!.id, { decision: "cancel" });
    expect(await status(second!.id)).toBe("cancelled");
  });

  it("needs permission and the right organization", async () => {
    const { id } = await createSubscription(operator, subInput());
    const [first] = await occ(id);
    for (const a of [operator, viewer]) await expect(decideRenewal(a, first!.id, { decision: "renew" })).rejects.toThrow(/permission/);
    const other = await makeOrg(db, ["owner"]);
    await expect(decideRenewal(other.actors["owner"]!, first!.id, { decision: "renew" })).rejects.toThrow(/not found/);
    expect(await status(first!.id)).toBe("scheduled");
  });
});

describe("invoices settle renewals", () => {
  it("links an approved invoice to its billing date, not mid-cycle ones, and undoes it when voided", async () => {
    const { id } = await createSubscription(operator, subInput({ renewalMode: "manual_approval" }));
    const [first, second] = await occ(id);
    const proration = await createInvoice(operator, invoiceInput({ subscriptionId: id, periodStart: "2027-01-12", periodEnd: "2027-01-25" }));
    await approveInvoice(approver, proration.id);
    expect((await occ(id)).some((r) => r.linkedInvoiceId)).toBe(false);

    const inv = await createInvoice(operator, invoiceInput({ subscriptionId: id, invoiceDate: "2026-12-26", periodStart: "2026-12-26", periodEnd: "2027-01-25" }));
    expect((await occ(id))[0]!.linkedInvoiceId).toBeNull(); // a draft proves nothing
    await approveInvoice(approver, inv.id);
    expect((await occ(id))[0]).toMatchObject({ id: first!.id, linkedInvoiceId: inv.id, status: "renewed" });
    expect(await pending(first!.id)).toHaveLength(0);
    await expect(decideRenewal(approver, first!.id, { decision: "cancel" })).rejects.toThrow(/already happened/);

    await changePrice(operator, id, { amount: "150.00", currency: "USD", effectiveFrom: "2026-12-27" });
    expect((await occ(id)).slice(0, 2).map((r) => Number(r.expectedAmount))).toEqual([100, 150]); // history isn't rewritten
    await voidInvoice(approver, inv.id, "Wrong invoice");
    expect((await occ(id))[0]).toMatchObject({ linkedInvoiceId: null, status: "awaiting_approval" });
    expect(await pending(first!.id)).toHaveLength(1);
    expect(second!.id).toBe((await occ(id))[1]!.id);
  });
});

describe("approval queue for invoices and payments", () => {
  it("asks for approval, keeps the amount current, and tells the requester the result", async () => {
    const { id } = await createInvoice(operator, invoiceInput({ invoiceNumber: "Q-1" }));
    await requestInvoiceApproval(operator, id);
    await expect(requestInvoiceApproval(operator, id)).rejects.toThrow(/already been requested/);
    await updateDraftInvoice(operator, id, invoiceInput({ invoiceNumber: "Q-1", lines: [{ description: "Seats", quantity: "3", unitAmount: "100.00" }] }));
    const [req] = await pending(id);
    expect(Number(req!.amount)).toBe(300);
    await expect(decideApproval(approver, req!.id, "reject", " ")).rejects.toThrow(/Say what needs to change/);
    await decideApproval(approver, req!.id, "reject", "Wrong quantity");
    expect((await db.select().from(s.invoices).where(eq(s.invoices.id, id)))[0]!.status).toBe("draft");
    expect((await inbox(operator))[0]).toMatchObject({ type: "approval_result", title: "Not approved: Invoice Q-1 from Northwind Cloud", body: "Wrong quantity", href: `/invoices/${id}` });
    await requestInvoiceApproval(operator, id);
    await approveInvoice(approver, id); // straight from the invoice page
    expect(await pending(id)).toHaveLength(0);
    expect((await inbox(operator))).toHaveLength(2);
  });

  it("queues payments for verification and keeps separation of duties", async () => {
    const { id } = await recordPayment(admin, { vendorId, paymentDate: "2026-12-18", currency: "USD", amount: "40.00", method: "wire" });
    const [req] = await pending(id);
    expect(req).toMatchObject({ type: "payment_verification", requestedBy: admin.userId });
    expect((await inbox(admin))).toHaveLength(0); // not asked to check their own payment
    await expect(decideApproval(admin, req!.id, "approve")).rejects.toThrow(/Someone else must verify/);
    expect(await pending(id)).toHaveLength(1);
    await expect(decideApproval(operator, req!.id, "approve")).rejects.toThrow(/permission/);
    await decideApproval(approver, req!.id, "approve");
    expect((await db.select().from(s.payments).where(eq(s.payments.id, id)))[0]!.status).toBe("verified");
    const direct = await recordPayment(operator, { vendorId, paymentDate: "2026-12-18", currency: "USD", amount: "41.00", method: "wire" });
    await verifyPayment(approver, direct.id);
    expect(await pending(direct.id)).toHaveLength(0);
    // Settled requests leave the unread list, and their e-mail isn't sent late.
    const asked = (await inbox(approver)).filter((n) => n.type === "approval");
    expect(asked).toHaveLength(2);
    for (const n of asked) expect(n).toMatchObject({ readAt: expect.any(Date), emailStatus: null });
  });

  it("can't be read or decided from another organization", async () => {
    const { id } = await recordPayment(operator, { vendorId, paymentDate: "2026-12-18", currency: "USD", amount: "40.00", method: "wire" });
    const [req] = await pending(id);
    const other = await makeOrg(db, ["owner"]);
    await expect(decideApproval(other.actors["owner"]!, req!.id, "approve")).rejects.toThrow(/not found/);
  });
});

describe("daily run", () => {
  const reminders = async (a: Actor) => (await inbox(a)).filter((n) => n.type === "renewal");

  it("reminds the subscription owner and finance once, however often it runs", async () => {
    const { id } = await createSubscription(operator, subInput({ ownerId: manager.userId }));
    expect(await runRenewals(org, "2026-12-19")).toBe("done");
    expect(await runRenewals(org, "2026-12-19")).toBe("skipped");
    setNow("2026-12-20T09:00:00Z");
    expect(await runRenewals(org, "2026-12-20")).toBe("done");
    for (const a of [manager, owner, admin]) expect(await reminders(a)).toHaveLength(1);
    for (const a of [viewer, operator, approver]) expect(await reminders(a)).toHaveLength(0);
    const [first] = await occ(id);
    expect((await reminders(manager))[0]).toMatchObject({
      title: "Atlas CRM renews in 7 days", body: "USD 100.00 expected on 26 Dec 2026 from Northwind Cloud. Last day to cancel: 23 Dec 2026 (4 days left).",
      href: `/renewals/${first!.id}`, emailStatus: "queued",
    });
    setNow("2026-12-22T09:00:00Z");
    await runRenewals(org, "2026-12-22");
    expect((await reminders(manager)).at(-1)!.body).toMatch(/1 day left/);
    expect(await reminders(manager)).toHaveLength(2);
  });

  it("says nothing about decided, paused or cancelled renewals, or to suspended members", async () => {
    const a = await createSubscription(operator, subInput({ name: "Decided" }));
    await decideRenewal(owner, (await occ(a.id))[0]!.id, { decision: "renew" });
    const b = await createSubscription(operator, subInput({ name: "Paused" }));
    await changeLifecycle(operator, b.id, { type: "pause" });
    await createSubscription(operator, subInput({ name: "Live", ownerId: manager.userId }));
    await db.update(s.memberships).set({ status: "suspended" }).where(and(eq(s.memberships.userId, manager.userId), eq(s.memberships.organizationId, org)));
    await db.delete(s.notifications).where(eq(s.notifications.organizationId, org));
    await runRenewals(org, "2026-12-19");
    expect((await reminders(owner)).map((n) => n.title)).toEqual(["Live renews in 7 days"]);
    expect(await reminders(manager)).toHaveLength(0);
  });

  it("reminds again on the day a decision was put off to", async () => {
    const { id } = await createSubscription(operator, subInput({ billingCycle: "annual", anchorDate: "2027-06-30", noticePeriodDays: 30 }));
    await decideRenewal(approver, (await occ(id))[0]!.id, { decision: "defer", deferToDate: "2026-12-21" });
    await runRenewals(org, "2026-12-19");
    expect(await reminders(approver)).toHaveLength(0);
    setNow("2026-12-21T09:00:00Z");
    await runRenewals(org, "2026-12-21");
    expect(await reminders(approver)).toHaveLength(1);
  });

  it("opens approvals as their window arrives, extends the schedule, and resumes paused subscriptions", async () => {
    const manual = await createSubscription(operator, subInput({ renewalMode: "manual_approval", anchorDate: "2027-01-20" }));
    const paused = await createSubscription(operator, subInput({ name: "Paused tool" }));
    await changeLifecycle(operator, paused.id, { type: "pause", resumeDate: "2027-01-10" });
    const [first] = await occ(manual.id);
    expect(first!.status).toBe("scheduled");
    setNow("2027-01-10T09:00:00Z");
    await runRenewals(org, "2027-01-10");
    expect(await status(first!.id)).toBe("awaiting_approval");
    expect(await pending(first!.id)).toHaveLength(1);
    expect((await occ(manual.id)).at(-1)!.scheduledDate).toBe("2028-01-20");
    expect((await db.select().from(s.subscriptions).where(eq(s.subscriptions.id, paused.id)))[0]).toMatchObject({ status: "active", pausedAt: null, resumeDate: null });
    const [run] = await db.select().from(s.jobRuns).where(eq(s.jobRuns.runKey, `${org}:2027-01-10`));
    expect(run).toMatchObject({ status: "succeeded", attempts: 1, stats: expect.objectContaining({ resumed: 1 }) });
  });

  it("starts each organization's run in its own morning, once per local day", async () => {
    await db.update(s.organizations).set({ timezone: "Asia/Karachi" }).where(eq(s.organizations.id, org));
    const due = async (iso: string) => (await dueRenewalRuns(new Date(iso))).find((r) => r.organizationId === org)?.date;
    expect(await due("2026-12-19T01:30:00Z")).toBeUndefined(); // 06:30 in Karachi
    expect(await due("2026-12-19T02:30:00Z")).toBe("2026-12-19");
    await runRenewals(org, "2026-12-19");
    expect(await due("2026-12-19T02:30:00Z")).toBeUndefined();
    expect(await due("2026-12-19T20:00:00Z")).toBeUndefined(); // 01:00 on the 20th
    expect(await due("2026-12-20T02:30:00Z")).toBe("2026-12-20");
  });
});

describe("job runner", () => {
  it("retries failures up to a limit, then reports once and stays failed", async () => {
    const key = `${org}:x`;
    let calls = 0, gaveUp = 0;
    const attempt = () => runJob("test.fail", key, async () => { calls++; throw new Error("boom"); }, async () => { gaveUp++; });
    for (let i = 0; i < MAX_ATTEMPTS; i++) await expect(attempt()).rejects.toThrow("boom");
    expect(await attempt()).toBe("skipped");
    expect([calls, gaveUp]).toEqual([MAX_ATTEMPTS, 1]);
    expect((await db.select().from(s.jobRuns).where(eq(s.jobRuns.runKey, key)))[0]).toMatchObject({ status: "failed", error: "boom", attempts: MAX_ATTEMPTS });
  });

  it("doesn't start twice while running, but takes over from a worker that died", async () => {
    const key = `${org}:y`;
    let inner: string | null = null;
    await runJob("test.lock", key, async () => { inner = await runJob("test.lock", key, async () => ({})); return {}; });
    expect(inner).toBe("skipped");
    await db.insert(s.jobRuns).values({ jobName: "test.lock", runKey: `${org}:z`, startedAt: new Date(NOW.getTime() - 60 * 60_000) });
    expect(await runJob("test.lock", `${org}:z`, async () => ({}))).toBe("done");
  });
});

describe("notifications and e-mail", () => {
  const note = (key: string) => notify(db, { organizationId: org, userIds: [owner.userId, null, owner.userId], type: "system", title: "Hello <b>", body: "Body", href: "/renewals", dedupeKey: key, email: true });

  it("are created once per key, and only their owner can open them", async () => {
    expect([await note("k1"), await note("k1")]).toEqual([1, 0]);
    const [n] = await inbox(owner);
    expect(await openNotification(admin, n!.id)).toBeNull();
    expect((await inbox(owner))[0]!.readAt).toBeNull();
    expect(await openNotification(owner, n!.id)).toBe("/renewals");
    expect((await inbox(owner))[0]!.readAt).not.toBeNull();
    await note("k2");
    await markAllRead(admin);
    expect((await inbox(owner))[1]!.readAt).toBeNull();
  });

  it("sends queued mail, retries failures, and skips when SMTP isn't set up", async () => {
    await db.update(s.notifications).set({ emailStatus: "skipped" }).where(eq(s.notifications.emailStatus, "queued"));
    const sent: Mail[] = [];
    let broken = true;
    setMailer({ async send(m) { if (broken) throw new Error("connection refused"); sent.push(m); } });
    await note("m1");
    expect(await deliverQueuedEmails()).toEqual({ sent: 0, failed: 1, skipped: 0 });
    broken = false;
    expect(await deliverQueuedEmails()).toEqual({ sent: 1, failed: 0, skipped: 0 });
    expect(await deliverQueuedEmails()).toEqual({ sent: 0, failed: 0, skipped: 0 });
    expect(sent[0]).toMatchObject({ to: owner.email, subject: "Hello <b>" });
    expect(sent[0]!.html).toContain("Hello &lt;b&gt;");
    expect(sent[0]!.html).not.toContain("<b>");
    setMailer(null);
    await note("m2");
    expect(await deliverQueuedEmails()).toEqual({ sent: 0, failed: 0, skipped: 1 });
  });

  it("keeps line breaks out of the subject", () => {
    expect(notificationMail({ to: "a@b.test", title: "A\r\nBcc: x@y.test", body: null, href: null, organization: "O" }).subject).toBe("A Bcc: x@y.test");
  });
});
