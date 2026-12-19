import { addDaysIso, daysBetween, formatDate, monthStart } from "./dates";

/** Calendar-month arithmetic on YYYY-MM-DD. The day is clamped (31 Jan + 1 month = 28/29 Feb). */
export function addMonthsIso(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const first = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return `${first.toISOString().slice(0, 8)}${String(Math.min(d, last)).padStart(2, "0")}`;
}

// ── Budget periods ───────────────────────────────────────────────────────────
export const PERIOD_MONTHS = { monthly: 1, quarterly: 3, annual: 12 } as const;
export type PeriodType = keyof typeof PERIOD_MONTHS;
export type Period = { start: string; end: string };

/** The n-th period (0 = first) of a budget that starts on the 1st of a month. */
export function nthPeriod(first: string, type: PeriodType, n: number): Period {
  const size = PERIOD_MONTHS[type];
  return { start: addMonthsIso(first, n * size), end: addDaysIso(addMonthsIso(first, (n + 1) * size), -1) };
}

/** Which period a date falls in. Negative before the first one. */
export function periodIndex(first: string, type: PeriodType, date: string): number {
  const months = (Number(date.slice(0, 4)) - Number(first.slice(0, 4))) * 12 + Number(date.slice(5, 7)) - Number(first.slice(5, 7));
  return Math.floor(months / PERIOD_MONTHS[type]);
}

export function periodLabel(p: Period): string {
  const months = (Number(p.end.slice(0, 4)) - Number(p.start.slice(0, 4))) * 12 + Number(p.end.slice(5, 7)) - Number(p.start.slice(5, 7)) + 1;
  if (months === 1) return formatDate(p.start, { month: "long", year: "numeric" });
  if (months === 12 && p.start.slice(5) === "01-01") return p.start.slice(0, 4);
  const sameYear = p.start.slice(0, 4) === p.end.slice(0, 4);
  return `${formatDate(p.start, sameYear ? { month: "short" } : { month: "short", year: "numeric" })} – ${formatDate(p.end, { month: "short", year: "numeric" })}`;
}

// ── Report ranges ────────────────────────────────────────────────────────────
export const RANGES = ["12m", "ytd", "quarter", "month", "last-year"] as const;
export type RangeKey = (typeof RANGES)[number] | "custom";
export const RANGE_LABELS: Record<RangeKey, string> = {
  "12m": "Last 12 months", ytd: "This year", quarter: "This quarter", month: "This month", "last-year": "Last year", custom: "Custom dates",
};
/** Dates to report on, and the equally long stretch before it to compare with. */
export type ReportRange = { key: RangeKey; from: string; to: string; prevFrom: string; prevTo: string };

const isDate = (v: unknown): v is string => typeof v === "string" && /^(19|20|21)\d\d-\d\d-\d\d$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
const MAX_DAYS = 3660;

/** Reads a range from URL parameters. Anything invalid falls back to the last 12 months. */
export function reportRange(p: { range?: string; from?: string; to?: string }, today: string): ReportRange {
  const shifted = (key: RangeKey, from: string, to: string, months: number): ReportRange =>
    ({ key, from, to, prevFrom: addMonthsIso(from, -months), prevTo: addMonthsIso(to, -months) });
  const year = today.slice(0, 4), month = monthStart(today);
  if (isDate(p.from) && isDate(p.to) && p.from <= p.to && daysBetween(p.from, p.to) <= MAX_DAYS) {
    const days = daysBetween(p.from, p.to) + 1;
    return { key: "custom", from: p.from, to: p.to, prevFrom: addDaysIso(p.from, -days), prevTo: addDaysIso(p.from, -1) };
  }
  switch (p.range) {
    case "month": return shifted("month", month, today, 1);
    case "quarter": return shifted("quarter", addMonthsIso(month, -((Number(today.slice(5, 7)) - 1) % 3)), today, 3);
    case "ytd": return shifted("ytd", `${year}-01-01`, today, 12);
    case "last-year": return shifted("last-year", `${Number(year) - 1}-01-01`, `${Number(year) - 1}-12-31`, 12);
    default: return shifted("12m", addMonthsIso(month, -11), today, 12);
  }
}

/** Every month touched by a range, as its first day. */
export function monthsIn(from: string, to: string): string[] {
  const out: string[] = [];
  for (let m = monthStart(from); m <= to; m = addMonthsIso(m, 1)) out.push(m);
  return out;
}
