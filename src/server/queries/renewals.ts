import "server-only";
import { and, asc, desc, eq, gte, inArray, like, lt, lte, or, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  approvalRequests, invoices, jobRuns, organizations, renewalDecisions, renewalOccurrences, renewalReminders, subscriptions, subscriptionPrices, subscriptionTerms, users, vendors,
} from "@/db/schema";
import { addDaysIso } from "@/lib/dates";
import { RENEWALS_JOB } from "@/server/jobs/renewals";

export const RENEWAL_VIEWS = ["soon", "quarter", "year", "past"] as const;
export type RenewalView = (typeof RENEWAL_VIEWS)[number];
/** "Decide soon" covers deadlines this many days away. */
export const SOON_DAYS = 14;

const columns = {
  id: renewalOccurrences.id, date: renewalOccurrences.scheduledDate, periodEnd: renewalOccurrences.periodEnd, noticeDeadline: renewalOccurrences.noticeDeadline,
  amount: renewalOccurrences.expectedAmount, currency: renewalOccurrences.currencyCode, status: renewalOccurrences.status,
  invoiceId: renewalOccurrences.linkedInvoiceId, invoiceNumber: invoices.invoiceNumber, invoiceStatus: invoices.status,
  subscriptionId: subscriptions.id, subscription: subscriptions.name, renewalMode: subscriptions.renewalMode, trial: sql<boolean>`${subscriptions.status} = 'trial'`, vendor: vendors.name,
};
export type RenewalRow = Awaited<ReturnType<typeof listRenewals>>[number];

const base = () => db.select(columns).from(renewalOccurrences)
  .innerJoin(subscriptions, eq(subscriptions.id, renewalOccurrences.subscriptionId))
  .innerJoin(vendors, eq(vendors.id, subscriptions.vendorId))
  .leftJoin(invoices, eq(invoices.id, renewalOccurrences.linkedInvoiceId));

const undecided = or(
  eq(renewalOccurrences.status, "awaiting_approval"),
  eq(renewalOccurrences.status, "scheduled"),
);

export async function listRenewals(org: string, view: RenewalView, today: string) {
  const mine = eq(renewalOccurrences.organizationId, org);
  const expected = inArray(renewalOccurrences.status, ["scheduled", "awaiting_approval", "renewed"]);
  const where = {
    soon: and(undecided, or(
      eq(renewalOccurrences.status, "awaiting_approval"),
      and(gte(renewalOccurrences.noticeDeadline, today), lte(renewalOccurrences.noticeDeadline, addDaysIso(today, SOON_DAYS))),
    )),
    quarter: and(expected, gte(renewalOccurrences.scheduledDate, today), lte(renewalOccurrences.scheduledDate, addDaysIso(today, 90))),
    year: and(expected, gte(renewalOccurrences.scheduledDate, today), lte(renewalOccurrences.scheduledDate, addDaysIso(today, 365))),
    past: lt(renewalOccurrences.scheduledDate, today),
  }[view];
  return base().where(and(mine, where))
    .orderBy((view === "past" ? desc : asc)(renewalOccurrences.scheduledDate), asc(subscriptions.name)).limit(1000);
}

export async function countSoon(org: string, today: string): Promise<number> {
  return (await listRenewals(org, "soon", today)).length;
}

/** Billing dates and cancellation deadlines that fall between two dates. */
export async function listCalendar(org: string, from: string, to: string) {
  return base().where(and(
    eq(renewalOccurrences.organizationId, org), inArray(renewalOccurrences.status, ["scheduled", "awaiting_approval", "renewed"]),
    or(and(gte(renewalOccurrences.scheduledDate, from), lte(renewalOccurrences.scheduledDate, to)), and(gte(renewalOccurrences.noticeDeadline, from), lte(renewalOccurrences.noticeDeadline, to))),
  )).orderBy(asc(renewalOccurrences.scheduledDate), asc(subscriptions.name)).limit(1000);
}

export const listSubscriptionRenewals = (org: string, subscriptionId: string, today: string, limit = 4) =>
  base().where(and(eq(renewalOccurrences.organizationId, org), eq(renewalOccurrences.subscriptionId, subscriptionId), gte(renewalOccurrences.scheduledDate, today),
    inArray(renewalOccurrences.status, ["scheduled", "awaiting_approval", "renewed"]))).orderBy(asc(renewalOccurrences.scheduledDate)).limit(limit);

export async function getRenewalDetail(org: string, id: string) {
  const [row] = await db.select({
    o: renewalOccurrences, sub: subscriptions, term: subscriptionTerms, vendor: { id: vendors.id, name: vendors.name }, owner: users.name,
    invoice: { id: invoices.id, number: invoices.invoiceNumber, total: invoices.totalAmount, currency: invoices.currencyCode, status: invoices.status },
  }).from(renewalOccurrences)
    .innerJoin(subscriptions, eq(subscriptions.id, renewalOccurrences.subscriptionId))
    .innerJoin(subscriptionTerms, eq(subscriptionTerms.id, renewalOccurrences.termId))
    .innerJoin(vendors, eq(vendors.id, subscriptions.vendorId))
    .leftJoin(users, eq(users.id, subscriptions.ownerId))
    .leftJoin(invoices, eq(invoices.id, renewalOccurrences.linkedInvoiceId))
    .where(and(eq(renewalOccurrences.id, id), eq(renewalOccurrences.organizationId, org)));
  if (!row) return null;
  const [decisions, reminders, recentInvoices, prices] = await Promise.all([
    db.select({
      id: renewalDecisions.id, decision: renewalDecisions.decision, notes: renewalDecisions.notes, newAmount: renewalDecisions.newAmount,
      deferToDate: renewalDecisions.deferToDate, createdAt: renewalDecisions.createdAt, by: users.name,
    }).from(renewalDecisions).innerJoin(users, eq(users.id, renewalDecisions.decidedBy))
      .where(and(eq(renewalDecisions.occurrenceId, id), eq(renewalDecisions.organizationId, org))).orderBy(desc(renewalDecisions.createdAt)),
    db.select({ kind: renewalReminders.kind, sentAt: sql<Date>`MIN(${renewalReminders.sentAt})`.mapWith(renewalReminders.sentAt), people: sql<number>`COUNT(*)`.mapWith(Number) })
      .from(renewalReminders).where(and(eq(renewalReminders.occurrenceId, id), eq(renewalReminders.organizationId, org)))
      .groupBy(renewalReminders.kind).orderBy(sql`MIN(${renewalReminders.sentAt})`),
    db.select({ id: invoices.id, number: invoices.invoiceNumber, date: invoices.invoiceDate, total: invoices.totalAmount, subtotal: invoices.subtotal, currency: invoices.currencyCode, status: invoices.status })
      .from(invoices).where(and(eq(invoices.organizationId, org), eq(invoices.subscriptionId, row.sub.id), sql`${invoices.status} <> 'void'`)).orderBy(desc(invoices.invoiceDate)).limit(3),
    db.select().from(subscriptionPrices).where(and(eq(subscriptionPrices.organizationId, org), eq(subscriptionPrices.subscriptionId, row.sub.id))).orderBy(desc(subscriptionPrices.effectiveFrom), desc(subscriptionPrices.createdAt)),
  ]);
  return { ...row, invoice: row.invoice?.id ? row.invoice : null, decisions, reminders, recentInvoices, prices };
}

/** When the daily check last finished for this organization. Null means the worker has never run here. */
/** When reminders last ran. `expected` is false while a new organization hasn't had its first morning yet. */
export async function lastRenewalRun(org: string): Promise<{ at: Date | null; expected: boolean }> {
  const [r] = await db.select({ at: jobRuns.finishedAt }).from(jobRuns)
    .where(and(eq(jobRuns.jobName, RENEWALS_JOB), eq(jobRuns.status, "succeeded"), like(jobRuns.runKey, `${org}:%`))).orderBy(desc(jobRuns.finishedAt)).limit(1);
  if (r?.at) return { at: r.at, expected: true };
  const [o] = await db.select({ createdAt: organizations.createdAt }).from(organizations).where(eq(organizations.id, org));
  return { at: null, expected: !!o && Date.now() - o.createdAt.getTime() > 2 * 86_400_000 };
}

// ─── Approvals ───────────────────────────────────────────────────────────────

const requester = sql<string | null>`(SELECT u.name FROM users u WHERE u.id = "approval_requests"."requested_by")`;
const resolver = sql<string | null>`(SELECT u.name FROM users u WHERE u.id = "approval_requests"."resolved_by")`;
const approvalColumns = {
  id: approvalRequests.id, type: approvalRequests.type, resourceId: approvalRequests.resourceId, title: approvalRequests.title, amount: approvalRequests.amount,
  currency: approvalRequests.currencyCode, status: approvalRequests.status, dueAt: approvalRequests.dueAt, createdAt: approvalRequests.createdAt,
  requestedBy: approvalRequests.requestedBy, requestedByName: requester, resolvedByName: resolver, resolvedAt: approvalRequests.resolvedAt, note: approvalRequests.resolutionNote,
  /** For invoices that were already paid when they were entered. */
  paidOn: sql<string | null>`(SELECT i.paid_on::text FROM invoices i WHERE "approval_requests"."type" = 'invoice_approval' AND i.id = "approval_requests"."resource_id")`,
};

export async function listApprovals(org: string, view: "waiting" | "decided") {
  return db.select(approvalColumns).from(approvalRequests)
    .where(and(eq(approvalRequests.organizationId, org), view === "waiting" ? eq(approvalRequests.status, "pending") : inArray(approvalRequests.status, ["approved", "rejected"])))
    .orderBy(...(view === "waiting" ? [sql`${approvalRequests.dueAt} ASC NULLS LAST`, asc(approvalRequests.createdAt)] : [desc(approvalRequests.resolvedAt)])).limit(300);
}

export async function countPendingApprovals(org: string): Promise<number> {
  const [r] = await db.select({ n: sql<number>`COUNT(*)`.mapWith(Number) }).from(approvalRequests)
    .where(and(eq(approvalRequests.organizationId, org), eq(approvalRequests.status, "pending")));
  return r?.n ?? 0;
}

/** The newest request about one thing, e.g. to show on an invoice. */
export async function latestApproval(org: string, type: "invoice_approval" | "payment_verification" | "renewal", resourceId: string) {
  const [r] = await db.select(approvalColumns).from(approvalRequests)
    .where(and(eq(approvalRequests.organizationId, org), eq(approvalRequests.type, type), eq(approvalRequests.resourceId, resourceId)))
    .orderBy(desc(approvalRequests.createdAt)).limit(1);
  return r ?? null;
}
