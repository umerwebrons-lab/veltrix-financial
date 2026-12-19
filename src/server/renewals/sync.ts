import { and, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import type { DbOrTx } from "@/db";
import { invoices, renewalDecisions, renewalOccurrences, subscriptions, subscriptionPrices, subscriptionTerms, vendors } from "@/db/schema";
import { addDaysIso, daysBetween, formatDate, todayInTz } from "@/lib/dates";
import { toDecimal } from "@/lib/money";
import { openApproval, refreshApproval, resolveApproval } from "@/server/approvals";
import { planOccurrences, type PlannedOccurrence } from "./plan";
import { approxDays, decisionLeadDays } from "./recurrence";

/** How far ahead billing dates are kept: a full annual cycle plus room for notice periods. */
export const HORIZON_DAYS = 400;

export type SyncStats = { added: number; updated: number; removed: number };

type Occurrence = typeof renewalOccurrences.$inferSelect;
export const deadlineAt = (date: string) => new Date(`${date}T23:59:59Z`);

const sameForecast = (e: Occurrence, p: PlannedOccurrence) =>
  e.termId === p.termId && e.periodStart === p.periodStart && e.periodEnd === p.periodEnd && e.noticeDeadline === p.noticeDeadline
  && e.currencyCode === p.currencyCode && toDecimal(e.expectedAmount).eq(toDecimal(p.expectedAmount));

/**
 * Makes a subscription's future occurrences match its terms, prices and state. Runs in the same
 * transaction as every change to a subscription, and daily from the worker. Safe to repeat.
 * Past occurrences and ones with an invoice are history and are never touched.
 */
export async function syncRenewals(tx: DbOrTx, organizationId: string, subscriptionId: string, now = new Date()): Promise<SyncStats> {
  const [row] = await tx.select({ sub: subscriptions, vendor: vendors.name }).from(subscriptions)
    .innerJoin(vendors, eq(vendors.id, subscriptions.vendorId))
    .where(and(eq(subscriptions.id, subscriptionId), eq(subscriptions.organizationId, organizationId)));
  if (!row) return { added: 0, updated: 0, removed: 0 };
  const { sub } = row;
  const terms = await tx.select().from(subscriptionTerms).where(eq(subscriptionTerms.subscriptionId, sub.id));
  const prices = await tx.select().from(subscriptionPrices).where(eq(subscriptionPrices.subscriptionId, sub.id));
  const termById = new Map(terms.map((t) => [t.id, t]));
  const current = terms.find((t) => !t.effectiveTo) ?? terms[0];
  const today = todayInTz(current?.billingTimezone ?? "UTC", now);

  const plan = planOccurrences(sub, terms, prices, today, addDaysIso(today, HORIZON_DAYS));
  const existing = await tx.select().from(renewalOccurrences)
    .where(and(eq(renewalOccurrences.subscriptionId, sub.id), gte(renewalOccurrences.scheduledDate, today)));
  const byDate = new Map(existing.map((e) => [e.scheduledDate, e]));

  const needsDecision = (p: PlannedOccurrence) => {
    if (sub.renewalMode !== "manual_approval") return false;
    const t = termById.get(p.termId)!;
    return today >= addDaysIso(p.noticeDeadline, -decisionLeadDays({ unit: t.intervalUnit, count: t.intervalCount }));
  };
  const approval = (id: string) => ({ organizationId, type: "renewal" as const, resourceId: id });
  const approvalText = (p: PlannedOccurrence) => ({
    title: `${sub.name} renewal on ${formatDate(p.scheduledDate)}`, amount: p.expectedAmount, currencyCode: p.currencyCode, dueAt: deadlineAt(p.noticeDeadline),
  });
  const openFor = (id: string, p: PlannedOccurrence) => openApproval(tx, {
    ...approval(id), ...approvalText(p), requestedBy: null, body: `${row.vendor}. Last day to cancel: ${formatDate(p.noticeDeadline)}.`,
  });

  const stats: SyncStats = { added: 0, updated: 0, removed: 0 };

  const missing = plan.filter((p) => !byDate.has(p.scheduledDate));
  if (missing.length) {
    const added = await tx.insert(renewalOccurrences).values(missing.map((p) => ({
      organizationId, subscriptionId: sub.id, ...p, status: needsDecision(p) ? "awaiting_approval" as const : "scheduled" as const,
    }))).onConflictDoNothing().returning();
    stats.added = added.length;
    for (const o of added) if (o.status === "awaiting_approval") await openFor(o.id, missing.find((p) => p.scheduledDate === o.scheduledDate)!);
  }

  for (const p of plan) {
    const e = byDate.get(p.scheduledDate);
    if (!e || e.linkedInvoiceId) continue;
    const status = e.status === "renewed" ? "renewed" as const : needsDecision(p) ? "awaiting_approval" as const : "scheduled" as const;
    if (e.status !== status || !sameForecast(e, p)) {
      await tx.update(renewalOccurrences).set({ ...p, status, updatedAt: new Date() }).where(eq(renewalOccurrences.id, e.id));
      stats.updated++;
    }
    if (status === "awaiting_approval") {
      if (e.status === status) await refreshApproval(tx, { ...approval(e.id), ...approvalText(p) });
      else await openFor(e.id, p);
    } else if (e.status === "awaiting_approval") {
      await resolveApproval(tx, { ...approval(e.id), status: "cancelled", by: null, note: "A decision is no longer needed." });
    }
  }

  const planned = new Set(plan.map((p) => p.scheduledDate));
  const obsolete = existing.filter((e) => !planned.has(e.scheduledDate) && !e.linkedInvoiceId && !["cancelled", "skipped"].includes(e.status));
  if (obsolete.length) {
    const ended = ["cancelled", "expired", "archived"].includes(sub.status);
    const decided = new Set((await tx.selectDistinct({ id: renewalDecisions.occurrenceId }).from(renewalDecisions)
      .where(inArray(renewalDecisions.occurrenceId, obsolete.map((e) => e.id)))).map((d) => d.id));
    for (const e of obsolete) {
      if (e.status === "awaiting_approval") await resolveApproval(tx, { ...approval(e.id), status: "cancelled", by: null, note: "This renewal is no longer planned." });
      // New terms simply replace the forecast; a renewal someone decided on stays on record.
      if (!ended && sub.status !== "paused" && !decided.has(e.id)) await tx.delete(renewalOccurrences).where(eq(renewalOccurrences.id, e.id));
      else await tx.update(renewalOccurrences).set({ status: ended ? "cancelled" : "skipped", updatedAt: new Date() }).where(eq(renewalOccurrences.id, e.id));
      stats.removed++;
    }
  }
  return stats;
}

type LinkableInvoice = Pick<typeof invoices.$inferSelect, "id" | "organizationId" | "subscriptionId" | "invoiceDate" | "periodStart">;

/**
 * An approved invoice settles the question of whether a renewal happened. Links it to the billing
 * date it belongs to: the printed period start if there is one, otherwise the invoice date. Mid-cycle
 * invoices (added seats, proration) match nothing and stay unlinked.
 */
export async function linkInvoiceToRenewal(tx: DbOrTx, inv: LinkableInvoice): Promise<string | null> {
  if (!inv.subscriptionId) return null;
  const rows = await tx.select({ o: renewalOccurrences, unit: subscriptionTerms.intervalUnit, count: subscriptionTerms.intervalCount })
    .from(renewalOccurrences).innerJoin(subscriptionTerms, eq(subscriptionTerms.id, renewalOccurrences.termId))
    .where(and(eq(renewalOccurrences.organizationId, inv.organizationId), eq(renewalOccurrences.subscriptionId, inv.subscriptionId),
      isNull(renewalOccurrences.linkedInvoiceId), inArray(renewalOccurrences.status, ["scheduled", "awaiting_approval", "renewed"])));
  const target = inv.periodStart ?? inv.invoiceDate;
  const best = rows
    .map((r) => ({ ...r, off: Math.abs(daysBetween(r.o.scheduledDate, target)), max: Math.min(inv.periodStart ? 3 : 10, Math.floor((approxDays({ unit: r.unit, count: r.count }) - 1) / (inv.periodStart ? 2 : 3))) }))
    .filter((r) => r.off <= r.max).sort((a, b) => a.off - b.off)[0];
  if (!best) return null;
  await tx.update(renewalOccurrences).set({ linkedInvoiceId: inv.id, status: "renewed", updatedAt: new Date() }).where(eq(renewalOccurrences.id, best.o.id));
  await resolveApproval(tx, { organizationId: inv.organizationId, type: "renewal", resourceId: best.o.id, status: "cancelled", by: null, note: "The vendor's invoice for this renewal was approved." });
  return best.o.id;
}

/** Voiding an invoice puts its renewal back to what was decided, or to undecided. */
export async function unlinkInvoiceFromRenewal(tx: DbOrTx, organizationId: string, invoiceId: string): Promise<void> {
  const [o] = await tx.select().from(renewalOccurrences)
    .where(and(eq(renewalOccurrences.organizationId, organizationId), eq(renewalOccurrences.linkedInvoiceId, invoiceId)));
  if (!o) return;
  const [d] = await tx.select({ n: sql<number>`COUNT(*)`.mapWith(Number) }).from(renewalDecisions)
    .where(and(eq(renewalDecisions.occurrenceId, o.id), inArray(renewalDecisions.decision, ["renew", "renegotiate"])));
  await tx.update(renewalOccurrences).set({ linkedInvoiceId: null, status: d?.n ? "renewed" : "scheduled", updatedAt: new Date() }).where(eq(renewalOccurrences.id, o.id));
  await syncRenewals(tx, organizationId, o.subscriptionId);
}
