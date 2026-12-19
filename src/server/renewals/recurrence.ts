/**
 * Billing-date arithmetic on calendar dates (YYYY-MM-DD). Pure functions, no timezone math:
 * the dates already belong to the term's billing timezone.
 *
 * Occurrence n is always computed from the anchor, never from occurrence n−1, so month-end
 * clamping doesn't drift: Jan 31 → Feb 28 → Mar 31 (not Mar 28).
 */
import { addDaysIso, daysBetween } from "@/lib/dates";

export type IntervalUnit = "day" | "week" | "month" | "year";
export type Interval = { unit: IntervalUnit; count: number };

const daysInMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

export function occurrenceDate(anchor: string, { unit, count }: Interval, n: number): string {
  if (unit === "day") return addDaysIso(anchor, n * count);
  if (unit === "week") return addDaysIso(anchor, n * count * 7);
  const [y, m, d] = anchor.split("-").map(Number) as [number, number, number];
  const months = y * 12 + (m - 1) + n * count * (unit === "year" ? 12 : 1);
  const year = Math.floor(months / 12), month = (months % 12) + 1;
  return `${year}-${String(month).padStart(2, "0")}-${String(Math.min(d, daysInMonth(year, month))).padStart(2, "0")}`;
}

/** Typical length of one interval, for scaling reminders and matching windows. Never used to compute dates. */
export const approxDays = ({ unit, count }: Interval) => count * { day: 1, week: 7, month: 30, year: 365 }[unit];

/** Smallest n ≥ 0 whose date is on or after `from`. */
export function firstIndexFrom(anchor: string, every: Interval, from: string): number {
  if (from <= anchor) return 0;
  // Start from a guess that can't overshoot, then walk forward.
  const longest = every.count * { day: 1, week: 7, month: 31, year: 366 }[every.unit];
  let n = Math.max(0, Math.floor(daysBetween(anchor, from) / longest) - 1);
  while (occurrenceDate(anchor, every, n) < from) n++;
  return n;
}

/** Occurrences with from ≤ date ≤ to, with the last day each one pays for. */
export function occurrencesBetween(anchor: string, every: Interval, from: string, to: string): { date: string; periodEnd: string }[] {
  const out: { date: string; periodEnd: string }[] = [];
  for (let n = firstIndexFrom(anchor, every, from); ; n++) {
    const date = occurrenceDate(anchor, every, n);
    if (date > to) return out;
    out.push({ date, periodEnd: addDaysIso(occurrenceDate(anchor, every, n + 1), -1) });
  }
}

// ─── Reminder rules ──────────────────────────────────────────────────────────

const LEADS = [30, 7, 1];

/** Days-before to remind at. A lead as long as the cycle itself would fire for every renewal all the time, so it's dropped. */
export const reminderLeads = (every: Interval) => LEADS.filter((l) => l < approxDays(every));

/** How long before the cancellation deadline a renewal needs a decision (and an approval opens). */
export const decisionLeadDays = (every: Interval) => reminderLeads(every)[0] ?? 0;

/** The one reminder that applies `daysLeft` days before a date: the tightest lead already reached. Null when none is due. */
export function dueLead(leads: number[], daysLeft: number): number | null {
  if (daysLeft < 0) return null;
  const reached = leads.filter((l) => daysLeft <= l);
  return reached.length ? Math.min(...reached) : null;
}
