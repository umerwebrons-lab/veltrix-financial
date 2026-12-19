import { and, eq } from "drizzle-orm";
import { db, type DbOrTx } from "@/db";
import { fxRates, organizations } from "@/db/schema";
import { writeAudit } from "@/lib/audit";
import { addDaysIso } from "@/lib/dates";
import { toDecimal } from "@/lib/money";
import { type Actor, DomainError, assertCan, assertCurrency, assertIsoDate, auditActor } from "./common";

async function baseCurrencyOf(tx: DbOrTx, organizationId: string): Promise<string> {
  const [org] = await tx.select({ c: organizations.baseCurrency }).from(organizations).where(eq(organizations.id, organizationId));
  return org!.c;
}

/**
 * Records what 1 unit of a currency was worth in the base currency from a date on. Entering the same currency
 * and date again corrects that rate; reports then use the corrected value, and the audit log keeps the old one.
 */
export async function saveRate(actor: Actor, input: { currency: string; rate: string; date: string }): Promise<{ corrected: boolean }> {
  assertCan(actor, "budget:write");
  const currency = assertCurrency(input.currency);
  const raw = input.rate.trim();
  if (!/^\d{1,10}(\.\d{1,10})?$/.test(raw) || toDecimal(raw).lte(0)) throw new DomainError("invalid", "Enter the rate as a number above 0, with up to 10 decimals, such as 1.0850.");
  if (!input.date) throw new DomainError("invalid", "Enter the date the rate applies from.");
  assertIsoDate(input.date, "Date");
  if (input.date < "1990-01-01" || input.date > addDaysIso(new Date().toISOString().slice(0, 10), 1)) throw new DomainError("invalid", "The date can't be in the future. Forecasts use the latest recorded rate.");
  return db.transaction(async (tx) => {
    const base = await baseCurrencyOf(tx, actor.organizationId);
    if (currency === base) throw new DomainError("invalid", `${base} is the base currency, so it needs no rate.`);
    const key = and(eq(fxRates.organizationId, actor.organizationId), eq(fxRates.baseCurrency, currency), eq(fxRates.quoteCurrency, base), eq(fxRates.effectiveDate, input.date));
    const [before] = await tx.select().from(fxRates).where(key).for("update");
    const [after] = before
      ? await tx.update(fxRates).set({ rate: raw }).where(eq(fxRates.id, before.id)).returning()
      : await tx.insert(fxRates).values({ organizationId: actor.organizationId, baseCurrency: currency, quoteCurrency: base, rate: raw, effectiveDate: input.date, createdBy: actor.userId }).returning();
    await writeAudit(tx, auditActor(actor), { action: before ? "fx_rate.correct" : "fx_rate.create", resourceType: "fx_rate", resourceId: after!.id, before, after });
    return { corrected: !!before };
  });
}

export async function deleteRate(actor: Actor, id: string): Promise<void> {
  assertCan(actor, "budget:write");
  await db.transaction(async (tx) => {
    const [row] = await tx.delete(fxRates).where(and(eq(fxRates.id, id), eq(fxRates.organizationId, actor.organizationId))).returning();
    if (!row) throw new DomainError("not_found", "This rate doesn't exist any more.");
    await writeAudit(tx, auditActor(actor), { action: "fx_rate.delete", resourceType: "fx_rate", resourceId: id, before: row });
  });
}
