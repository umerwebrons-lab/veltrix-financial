import { addDaysIso, monthStart } from "./dates";
import { addMonthsIso } from "./periods";

export type RenewalFilter = "all" | "week" | "month" | "next";
export const RENEWAL_FILTERS: [RenewalFilter, string][] = [["all", "All"], ["week", "Next 7 days"], ["month", "This month"], ["next", "Next month"]];

/** First and last day each dashboard filter covers. Days that already passed aren't upcoming, so "this month" starts today. */
export function renewalWindow(f: RenewalFilter, today: string): [string, string] {
  const next = addMonthsIso(monthStart(today), 1);
  if (f === "week") return [today, addDaysIso(today, 7)];
  if (f === "month") return [today, addDaysIso(next, -1)];
  if (f === "next") return [next, addDaysIso(addMonthsIso(next, 1), -1)];
  return [today, addDaysIso(today, 365)];
}
