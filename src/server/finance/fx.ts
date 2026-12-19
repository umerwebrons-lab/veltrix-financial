import { and, asc, eq } from "drizzle-orm";
import { db, type DbOrTx } from "@/db";
import { fxRates } from "@/db/schema";
import { convertWithRate, type Decimal, type MoneyInput } from "@/lib/money";

export type Rate = { currency: string; rate: string; date: string };
/** `rate` is null when the amount was already in the base currency. */
export type Converted = { amount: Decimal; rate: Rate | null };

/**
 * Recorded exchange rates of one organization into its base currency. A rate applies from its date until
 * the next one. There's no fallback: a date before the first rate has none, and the amount stays unconverted.
 */
export class RateBook {
  private byCurrency: Map<string, Rate[]>;
  constructor(public readonly base: string, rates: Rate[]) {
    this.byCurrency = Map.groupBy([...rates].sort((a, b) => a.date.localeCompare(b.date)), (r) => r.currency);
  }
  find(currency: string, date: string): Rate | null {
    return this.byCurrency.get(currency)?.findLast((r) => r.date <= date) ?? null;
  }
  convert(amount: MoneyInput, currency: string, date: string): Converted | null {
    if (currency === this.base) return { amount: convertWithRate(amount, "1", this.base), rate: null };
    const rate = this.find(currency, date);
    return rate && { amount: convertWithRate(amount, rate.rate, this.base), rate };
  }
}

export async function loadRates(organizationId: string, base: string, conn: DbOrTx = db): Promise<RateBook> {
  const rows = await conn.select({ currency: fxRates.baseCurrency, rate: fxRates.rate, date: fxRates.effectiveDate }).from(fxRates)
    .where(and(eq(fxRates.organizationId, organizationId), eq(fxRates.quoteCurrency, base))).orderBy(asc(fxRates.effectiveDate));
  return new RateBook(base, rows);
}
