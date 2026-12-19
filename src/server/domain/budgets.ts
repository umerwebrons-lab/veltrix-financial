import { and, eq, gt } from "drizzle-orm";
import { db, type DbOrTx } from "@/db";
import { budgetChanges, budgets, memberships, organizations, subscriptions, vendors } from "@/db/schema";
import { writeAudit } from "@/lib/audit";
import { todayInTz } from "@/lib/dates";
import { moneyString, parseAmount, toDecimal } from "@/lib/money";
import { nthPeriod, PERIOD_MONTHS, type PeriodType } from "@/lib/periods";
import { BUDGET_SCOPES, currentPeriod, limitFor, type BudgetScope } from "@/server/finance/budget";
import { type Actor, DomainError, assertCan, assertIsoDate, auditActor, clean, isUniqueViolation } from "./common";
import { assertReference } from "./reference";

export type BudgetInput = { name: string; scope: string; scopeRefId?: string | null; periodType: string; periodStart: string; amount: string; ownerId?: string | null };

function amountIn(raw: string, currency: string): string {
  const d = parseAmount(raw, currency);
  if (!d || d.lte(0)) throw new DomainError("invalid", `Enter the limit as an amount above 0 in ${currency}.`);
  return moneyString(d, currency);
}

async function orgOf(tx: DbOrTx, id: string) {
  const [org] = await tx.select({ currency: organizations.baseCurrency, tz: organizations.timezone }).from(organizations).where(eq(organizations.id, id));
  return org!;
}

async function assertScope(tx: DbOrTx, org: string, scope: BudgetScope, ref: string | null): Promise<void> {
  if (scope === "organization") return;
  if (!ref) throw new DomainError("invalid", `Choose the ${scope} this budget is for.`);
  if (scope === "category" || scope === "department") return assertReference(org, scope, ref, tx);
  const t = scope === "vendor" ? vendors : subscriptions;
  const [row] = await tx.select({ id: t.id }).from(t).where(and(eq(t.id, ref), eq(t.organizationId, org)));
  if (!row) throw new DomainError("invalid", `${scope === "vendor" ? "Vendor" : "Subscription"} not found.`);
}

async function assertOwner(tx: DbOrTx, org: string, ownerId: string | null): Promise<void> {
  if (!ownerId) return;
  const [m] = await tx.select({ id: memberships.id }).from(memberships).where(and(eq(memberships.organizationId, org), eq(memberships.userId, ownerId), eq(memberships.status, "active")));
  if (!m) throw new DomainError("invalid", "The responsible person must be an active member.");
}

const taken = (e: unknown) => (isUniqueViolation(e, "budgets_scope_uq") ? new DomainError("duplicate", "There's already a running budget for that with the same period. Change its limit instead.") : e);

export async function createBudget(actor: Actor, input: BudgetInput): Promise<{ id: string }> {
  assertCan(actor, "budget:write");
  const name = clean(input.name, 120);
  if (!name) throw new DomainError("invalid", "Give the budget a name.");
  if (!(BUDGET_SCOPES as readonly string[]).includes(input.scope)) throw new DomainError("invalid", "Choose what the budget covers.");
  if (!Object.hasOwn(PERIOD_MONTHS, input.periodType)) throw new DomainError("invalid", "Choose monthly, quarterly or yearly.");
  const scope = input.scope as BudgetScope, scopeRefId = scope === "organization" ? null : input.scopeRefId || null, ownerId = input.ownerId || null;
  if (!input.periodStart) throw new DomainError("invalid", "Choose the month it starts.");
  assertIsoDate(input.periodStart, "Start");
  if (!input.periodStart.endsWith("-01") || input.periodStart < "2000-01-01" || input.periodStart > "2100-01-01") throw new DomainError("invalid", "A budget starts on the first day of a month.");
  try {
    return await db.transaction(async (tx) => {
      const { currency } = await orgOf(tx, actor.organizationId);
      await assertScope(tx, actor.organizationId, scope, scopeRefId);
      await assertOwner(tx, actor.organizationId, ownerId);
      const [row] = await tx.insert(budgets).values({
        organizationId: actor.organizationId, name, scope, scopeRefId, periodType: input.periodType as PeriodType, periodStart: input.periodStart,
        amount: amountIn(input.amount, currency), currencyCode: currency, ownerId, createdBy: actor.userId,
      }).returning();
      await writeAudit(tx, auditActor(actor), { action: "budget.create", resourceType: "budget", resourceId: row!.id, after: row });
      return { id: row!.id };
    });
  } catch (e) { throw taken(e); }
}

async function lock(tx: DbOrTx, actor: Actor, id: string) {
  const [b] = await tx.select().from(budgets).where(and(eq(budgets.id, id), eq(budgets.organizationId, actor.organizationId))).for("update");
  if (!b) throw new DomainError("not_found", "Budget not found.");
  return b;
}

/** Name and responsible person. What it covers and its period never change: that would rewrite its history. */
export async function updateBudget(actor: Actor, id: string, input: { name: string; ownerId?: string | null }): Promise<void> {
  assertCan(actor, "budget:write");
  const name = clean(input.name, 120), ownerId = input.ownerId || null;
  if (!name) throw new DomainError("invalid", "Give the budget a name.");
  await db.transaction(async (tx) => {
    const before = await lock(tx, actor, id);
    if (ownerId !== before.ownerId) await assertOwner(tx, actor.organizationId, ownerId);
    const [after] = await tx.update(budgets).set({ name, ownerId, updatedAt: new Date() }).where(eq(budgets.id, id)).returning();
    await writeAudit(tx, auditActor(actor), { action: "budget.update", resourceType: "budget", resourceId: id, before, after });
  });
}

/** Sets the limit from this period or the next one on. Periods before it keep the limit they had. */
export async function changeBudgetLimit(actor: Actor, id: string, input: { amount: string; from: string }): Promise<{ effectiveFrom: string }> {
  assertCan(actor, "budget:write");
  if (input.from !== "current" && input.from !== "next") throw new DomainError("invalid", "Choose when the new limit starts.");
  return db.transaction(async (tx) => {
    const b = await lock(tx, actor, id);
    if (b.archivedAt) throw new DomainError("conflict", "This budget is stopped. Start it again to change its limit.");
    const { tz } = await orgOf(tx, actor.organizationId);
    const amount = amountIn(input.amount, b.currencyCode);
    const now = currentPeriod(b, todayInTz(tz)).index;
    const effectiveFrom = nthPeriod(b.periodStart, b.periodType, now + (input.from === "next" ? 1 : 0)).start;
    const changes = await tx.select().from(budgetChanges).where(eq(budgetChanges.budgetId, id));
    const before = { effectiveFrom, amount: limitFor(b, changes, effectiveFrom), later: changes.filter((c) => c.effectiveFrom > effectiveFrom).map((c) => ({ effectiveFrom: c.effectiveFrom, amount: c.amount })) };
    // A change planned for later would silently undo this one.
    await tx.delete(budgetChanges).where(and(eq(budgetChanges.budgetId, id), gt(budgetChanges.effectiveFrom, effectiveFrom)));
    await tx.insert(budgetChanges).values({ organizationId: actor.organizationId, budgetId: id, effectiveFrom, amount, createdBy: actor.userId })
      .onConflictDoUpdate({ target: [budgetChanges.budgetId, budgetChanges.effectiveFrom], set: { amount, createdBy: actor.userId, createdAt: new Date() } });
    if (before.later.length || !toDecimal(before.amount).eq(toDecimal(amount))) {
      await writeAudit(tx, auditActor(actor), { action: "budget.change_limit", resourceType: "budget", resourceId: id, before, after: { effectiveFrom, amount } });
    }
    return { effectiveFrom };
  });
}

/** Stops a budget after its current period, or starts it again. Its history stays. */
export async function setBudgetArchived(actor: Actor, id: string, archived: boolean): Promise<void> {
  assertCan(actor, "budget:write");
  try {
    await db.transaction(async (tx) => {
      const b = await lock(tx, actor, id);
      if (!!b.archivedAt === archived) return;
      const { tz } = await orgOf(tx, actor.organizationId);
      const periodEnd = archived ? currentPeriod(b, todayInTz(tz)).period.end : null;
      await tx.update(budgets).set({ archivedAt: archived ? new Date() : null, periodEnd, updatedAt: new Date() }).where(eq(budgets.id, id));
      await writeAudit(tx, auditActor(actor), { action: archived ? "budget.stop" : "budget.restart", resourceType: "budget", resourceId: id, before: { periodEnd: b.periodEnd }, after: { periodEnd } });
    });
  } catch (e) { throw taken(e); }
}
