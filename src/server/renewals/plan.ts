/** Turns a subscription's terms, prices and state into its expected billing dates. Pure: no database, no clock. */
import { addDaysIso } from "@/lib/dates";
import { occurrencesBetween, type IntervalUnit } from "./recurrence";

export type PlanTerm = {
  id: string; intervalUnit: IntervalUnit; intervalCount: number; anchorDate: string; noticePeriodDays: number;
  effectiveFrom: string; effectiveTo: string | null;
};
export type PlanPrice = { amount: string; currencyCode: string; effectiveFrom: string; effectiveTo: string | null };
export type PlanSubscription = {
  status: string; trialEndDate: string | null; resumeDate: string | null; cancellationEffectiveDate: string | null;
};
export type PlannedOccurrence = {
  termId: string; scheduledDate: string; periodStart: string; periodEnd: string; noticeDeadline: string;
  expectedAmount: string; currencyCode: string;
};

const max = (a: string, b: string) => (a > b ? a : b);
const min = (a: string, b: string) => (a < b ? a : b);

export function planOccurrences(sub: PlanSubscription, terms: PlanTerm[], prices: PlanPrice[], from: string, to: string): PlannedOccurrence[] {
  let start = from, end = to;
  switch (sub.status) {
    case "trial": case "active": break;
    case "paused": // nothing until it resumes; without a resume date there's nothing to expect
      if (!sub.resumeDate) return [];
      start = max(start, sub.resumeDate);
      break;
    case "cancelled": // billing dates up to the last day of service still happen
      if (!sub.cancellationEffectiveDate) return [];
      end = min(end, sub.cancellationEffectiveDate);
      break;
    default: return []; // expired, archived
  }

  const out = new Map<string, PlannedOccurrence>();
  for (const t of terms) {
    // Billing starts when the trial ends, unless a later first billing date was entered.
    const anchor = sub.status === "trial" && sub.trialEndDate ? max(t.anchorDate, sub.trialEndDate) : t.anchorDate;
    const windowEnd = t.effectiveTo ? min(end, t.effectiveTo) : end;
    for (const o of occurrencesBetween(anchor, { unit: t.intervalUnit, count: t.intervalCount }, max(start, t.effectiveFrom), windowEnd)) {
      const price = prices.find((p) => p.effectiveFrom <= o.date && (!p.effectiveTo || p.effectiveTo >= o.date));
      if (!price) continue; // no price is known for that date, so no amount is made up
      out.set(o.date, {
        termId: t.id, scheduledDate: o.date, periodStart: o.date, periodEnd: o.periodEnd,
        noticeDeadline: addDaysIso(o.date, -t.noticePeriodDays), expectedAmount: price.amount, currencyCode: price.currencyCode,
      });
    }
  }
  return [...out.values()].sort((a, b) => (a.scheduledDate < b.scheduledDate ? -1 : 1));
}
