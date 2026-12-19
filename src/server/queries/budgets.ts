import { and, desc, eq, isNotNull, isNull } from "drizzle-orm";
import { db, type DbOrTx } from "@/db";
import { budgetChanges, budgets, users } from "@/db/schema";
import { toDecimal } from "@/lib/money";
import { nthPeriod, type Period } from "@/lib/periods";
import { budgetHealth, currentPeriod, inScope, limitFor, type Health } from "@/server/finance/budget";
import { loadRates } from "@/server/finance/fx";
import { forecastEntries, type Org, owedEntries, paidEntries, type SpendEntry, totalOf, unconverted } from "@/server/finance/spend";

export type Budget = typeof budgets.$inferSelect;
export type BudgetStatus = {
  budget: Budget; period: Period; index: number; limit: string;
  /** Verified payments so far, approved invoices still to pay, and renewals expected before the period ends. */
  spent: string; owed: string; expected: string;
  /** spent + owed + expected, and what that leaves of the limit (negative when over). */
  projected: string; left: string; health: Health;
  gaps: ReturnType<typeof unconverted>;
  /** False for a budget that hasn't started yet, or has ended. */
  running: boolean;
};

const between = (es: SpendEntry[], p: Period) => es.filter((e) => e.date >= p.start && e.date <= p.end);

/** Where each budget stands in its current period. Loads the money once for all of them. */
export async function budgetStatuses(org: Org, list: Budget[], today: string, conn: DbOrTx = db): Promise<BudgetStatus[]> {
  if (!list.length) return [];
  const at = list.map((b) => ({ b, ...currentPeriod(b, today) }));
  const from = at.reduce((m, x) => (x.period.start < m ? x.period.start : m), today), to = at.reduce((m, x) => (x.period.end > m ? x.period.end : m), today);
  // One after another: inside a transaction these share a single connection.
  const rates = await loadRates(org.organizationId, org.baseCurrency, conn);
  const paid = await paidEntries(org, from, today, { rates, conn });
  const owed = await owedEntries(org, to, today, { rates, conn });
  const expected = await forecastEntries(org, today, to, today, { rates, conn });
  const changes = Map.groupBy(await conn.select().from(budgetChanges).where(eq(budgetChanges.organizationId, org.organizationId)), (c) => c.budgetId);

  return at.map(({ b, period, index }) => {
    const running = period.start <= today && period.end >= today;
    const mine = (es: SpendEntry[]) => es.filter((e) => inScope(b, e));
    const spentE = between(mine(paid), period);
    // Anything overdue still has to be paid, so it counts in the running period.
    const owedE = running ? mine(owed).filter((e) => e.date <= period.end) : [];
    const expectedE = running ? between(mine(expected), period) : [];
    const spent = totalOf(spentE), owedT = totalOf(owedE), expectedT = totalOf(expectedE);
    const projected = spent.plus(owedT).plus(expectedT), limit = limitFor(b, changes.get(b.id) ?? [], period.start);
    return {
      budget: b, period, index, limit, running, spent: spent.toString(), owed: owedT.toString(), expected: expectedT.toString(), projected: projected.toString(),
      left: toDecimal(limit).minus(projected).toString(), health: budgetHealth(limit, spent, projected), gaps: unconverted([...spentE, ...owedE, ...expectedE]),
    };
  });
}

export async function listBudgets(org: Org, today: string, opts: { stopped?: boolean; conn?: DbOrTx } = {}): Promise<BudgetStatus[]> {
  const conn = opts.conn ?? db;
  const rows = await conn.select().from(budgets).where(and(eq(budgets.organizationId, org.organizationId), opts.stopped ? isNotNull(budgets.archivedAt) : isNull(budgets.archivedAt))).orderBy(budgets.name, budgets.createdAt);
  return budgetStatuses(org, rows, today, conn);
}

const HISTORY = 12;

/** One budget: where it stands, and how earlier periods ended. */
export async function getBudget(org: Org, id: string, today: string) {
  const [row] = await db.select({ b: budgets, owner: users.name }).from(budgets).leftJoin(users, eq(users.id, budgets.ownerId))
    .where(and(eq(budgets.id, id), eq(budgets.organizationId, org.organizationId)));
  if (!row) return null;
  const b = row.b;
  const changes = await db.select({ effectiveFrom: budgetChanges.effectiveFrom, amount: budgetChanges.amount }).from(budgetChanges).where(eq(budgetChanges.budgetId, id)).orderBy(desc(budgetChanges.effectiveFrom));
  const status = (await budgetStatuses(org, [b], today))[0]!;
  const first = Math.max(0, status.index - HISTORY + 1);
  const periods = Array.from({ length: status.index - first + 1 }, (_, i) => nthPeriod(b.periodStart, b.periodType, first + i));
  const paid = (await paidEntries(org, periods[0]!.start, today)).filter((e) => inScope(b, e));
  const history = periods.map((period) => {
    const es = between(paid, period), limit = limitFor(b, changes, period.start), spent = totalOf(es);
    return { period, limit, spent: spent.toString(), over: spent.gt(toDecimal(limit)), gaps: unconverted(es), current: status.running && period.start === status.period.start };
  });
  return { ...status, owner: row.owner, history, nextChange: changes.find((c) => c.effectiveFrom > status.period.start) ?? null, entries: between(paid, status.period).reverse() };
}
