import { type Decimal, toDecimal } from "@/lib/money";
import { nthPeriod, periodIndex, type Period, type PeriodType } from "@/lib/periods";
import type { SpendEntry } from "./spend";

export const BUDGET_SCOPES = ["organization", "department", "category", "vendor", "subscription"] as const;
export type BudgetScope = (typeof BUDGET_SCOPES)[number];
export type BudgetChange = { effectiveFrom: string; amount: string };
type Scoped = { scope: BudgetScope; scopeRefId: string | null };
type Timed = { periodStart: string; periodEnd: string | null; periodType: PeriodType };

export function inScope(b: Scoped, e: SpendEntry): boolean {
  switch (b.scope) {
    case "organization": return true;
    case "vendor": return e.vendorId === b.scopeRefId;
    case "category": return e.categoryId === b.scopeRefId;
    case "subscription": return e.subscriptionId === b.scopeRefId;
    case "department": return e.departmentId === b.scopeRefId;
  }
}

/** The limit that applied to a period: the latest change on or before its first day. */
export const limitFor = (b: { amount: string }, changes: BudgetChange[], periodStart: string): string =>
  changes.filter((c) => c.effectiveFrom <= periodStart).sort((x, y) => y.effectiveFrom.localeCompare(x.effectiveFrom))[0]?.amount ?? b.amount;

/** The period to show: today's, the last one of a budget that ended, or the first one of a budget that hasn't started. */
export function currentPeriod(b: Timed, today: string): { index: number; period: Period } {
  const index = Math.max(0, periodIndex(b.periodStart, b.periodType, b.periodEnd && b.periodEnd < today ? b.periodEnd : today));
  return { index, period: nthPeriod(b.periodStart, b.periodType, index) };
}

export type Health = "over" | "at_risk" | "on_track";
/** Over: already spent more than the limit. At risk: it would be, once what's owed and expected is paid. */
export function budgetHealth(limit: string, spent: Decimal, projected: Decimal): Health {
  const l = toDecimal(limit);
  return spent.gt(l) ? "over" : projected.gt(l) ? "at_risk" : "on_track";
}
