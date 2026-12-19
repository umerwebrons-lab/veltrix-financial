import { and, desc, eq, exists, gte, inArray, isNull, lte, or } from "drizzle-orm";
import type { DbOrTx } from "@/db";
import { renewalDecisions, renewalOccurrences, renewalReminders, subscriptions, subscriptionTerms, vendors } from "@/db/schema";
import { addDaysIso, daysBetween, formatDate, todayInTz } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { notify, renewalRecipients } from "@/server/notify";
import { dueLead, reminderLeads, type Interval } from "./recurrence";

export type ReminderFacts = {
  subscription: string; vendor: string; amount: string; currency: string;
  scheduledDate: string; noticeDeadline: string; noticeDays: number; every: Interval;
  trial: boolean; awaiting: boolean; deferToDate: string | null;
};

/** A second, later stream about the billing date itself only helps when the cancellation deadline is well before it. */
const SEPARATE_STREAMS_FROM = 7;

/** Which reminders are due today. Each kind is sent once per person, so overlapping runs and catch-up days are harmless. */
export function dueReminders(f: ReminderFacts, today: string): string[] {
  const leads = reminderLeads(f.every);
  const out: string[] = [];
  const add = (prefix: string, date: string) => {
    const lead = dueLead(leads, daysBetween(today, date));
    if (lead != null) out.push(`${prefix}_${lead}d`);
  };
  if (f.noticeDays > 0) add("notice", f.noticeDeadline);
  if (f.noticeDays === 0 || f.noticeDays >= SEPARATE_STREAMS_FROM) add("renewal", f.scheduledDate);
  if (f.deferToDate && f.deferToDate <= today && f.scheduledDate > today) out.push(`defer_${f.deferToDate}`);
  return out;
}

const inDays = (n: number) => (n === 0 ? "today" : n === 1 ? "tomorrow" : `in ${n} days`);

export function reminderText(f: ReminderFacts, today: string): { title: string; body: string } {
  const toRenewal = daysBetween(today, f.scheduledDate), toDeadline = daysBetween(today, f.noticeDeadline);
  const title = f.trial
    ? `${f.subscription}: trial ends and billing starts ${inDays(toRenewal)}`
    : `${f.subscription} renews ${inDays(toRenewal)}${f.awaiting ? " and needs a decision" : ""}`;
  const deadline = f.noticeDays === 0 ? "Cancel before then if it isn't needed."
    : toDeadline < 0 ? `The last day to cancel was ${formatDate(f.noticeDeadline)}.`
    : toDeadline === 0 ? "Today is the last day to cancel."
    : `Last day to cancel: ${formatDate(f.noticeDeadline)} (${toDeadline} ${toDeadline === 1 ? "day" : "days"} left).`;
  return { title, body: `${formatMoney(f.amount, f.currency)} expected on ${formatDate(f.scheduledDate)} from ${f.vendor}. ${deadline}` };
}

/** Sends today's reminders for one organization. The ledger row and the notification commit together. */
export async function sendRenewalReminders(tx: DbOrTx, organizationId: string, now = new Date()): Promise<number> {
  const utcToday = now.toISOString().slice(0, 10);
  const rows = await tx.select({ o: renewalOccurrences, sub: subscriptions, term: subscriptionTerms, vendor: vendors.name })
    .from(renewalOccurrences)
    .innerJoin(subscriptions, eq(subscriptions.id, renewalOccurrences.subscriptionId))
    .innerJoin(subscriptionTerms, eq(subscriptionTerms.id, renewalOccurrences.termId))
    .innerJoin(vendors, eq(vendors.id, subscriptions.vendorId))
    .where(and(
      eq(renewalOccurrences.organizationId, organizationId), inArray(renewalOccurrences.status, ["scheduled", "awaiting_approval"]),
      isNull(renewalOccurrences.linkedInvoiceId), inArray(subscriptions.status, ["active", "trial"]),
      gte(renewalOccurrences.scheduledDate, addDaysIso(utcToday, -1)),
      // Deadlines within reach of the longest lead time, plus anything put off until now, however far out it is.
      or(
        lte(renewalOccurrences.noticeDeadline, addDaysIso(utcToday, 32)),
        exists(tx.select({ id: renewalDecisions.id }).from(renewalDecisions).where(and(
          eq(renewalDecisions.occurrenceId, renewalOccurrences.id), eq(renewalDecisions.decision, "defer"), lte(renewalDecisions.deferToDate, addDaysIso(utcToday, 1))))),
      ),
    ));
  if (!rows.length) return 0;
  const decisions = await tx.select().from(renewalDecisions)
    .where(inArray(renewalDecisions.occurrenceId, rows.map((r) => r.o.id))).orderBy(desc(renewalDecisions.createdAt));

  let sent = 0;
  for (const { o, sub, term, vendor } of rows) {
    const today = todayInTz(term.billingTimezone, now);
    const last = decisions.find((d) => d.occurrenceId === o.id);
    const facts: ReminderFacts = {
      subscription: sub.name, vendor, amount: o.expectedAmount, currency: o.currencyCode, scheduledDate: o.scheduledDate, noticeDeadline: o.noticeDeadline,
      noticeDays: term.noticePeriodDays, every: { unit: term.intervalUnit, count: term.intervalCount },
      trial: sub.status === "trial", awaiting: o.status === "awaiting_approval", deferToDate: last?.decision === "defer" ? last.deferToDate : null,
    };
    for (const kind of dueReminders(facts, today)) {
      const people = kind.startsWith("defer_") ? [last!.decidedBy] : await renewalRecipients(tx, organizationId, sub.ownerId);
      if (!people.length) continue;
      const fresh = await tx.insert(renewalReminders).values(people.map((userId) => ({ organizationId, occurrenceId: o.id, userId, kind })))
        .onConflictDoNothing().returning({ userId: renewalReminders.userId });
      if (!fresh.length) continue;
      sent += await notify(tx, {
        organizationId, userIds: fresh.map((r) => r.userId), type: "renewal", ...reminderText(facts, today),
        href: `/renewals/${o.id}`, dedupeKey: `renewal:${o.id}:${kind}`, email: true,
      });
    }
  }
  return sent;
}
