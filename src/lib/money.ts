import Decimal from "decimal.js";

// All monetary arithmetic goes through decimal.js. JS numbers are never used for money.
Decimal.set({ precision: 34, rounding: Decimal.ROUND_HALF_EVEN });

export type MoneyInput = string | number | Decimal | null | undefined;

export function toDecimal(value: MoneyInput): Decimal {
  if (value === null || value === undefined || value === "") return new Decimal(0);
  if (typeof value === "number" && !Number.isFinite(value)) throw new Error("Non-finite amount");
  return new Decimal(value.toString());
}

const minorUnitsCache = new Map<string, number>();
/** ISO-4217 minor units (USD 2, JPY 0, KWD 3). */
export function minorUnits(currency: string): number {
  const code = currency.toUpperCase();
  let n = minorUnitsCache.get(code);
  if (n === undefined) {
    n = new Intl.NumberFormat("en", { style: "currency", currency: code }).resolvedOptions().maximumFractionDigits ?? 2;
    minorUnitsCache.set(code, n);
  }
  return n;
}

/** Round to the currency's minor unit (banker's rounding for aggregates; half-up for single postings). */
export function roundMoney(value: MoneyInput, currency: string, mode: "half_up" | "half_even" = "half_up"): Decimal {
  return toDecimal(value).toDecimalPlaces(minorUnits(currency), mode === "half_up" ? Decimal.ROUND_HALF_UP : Decimal.ROUND_HALF_EVEN);
}

/** Canonical string for DB writes, e.g. "1234.50". */
export function moneyString(value: MoneyInput, currency: string): string {
  return roundMoney(value, currency).toFixed(minorUnits(currency));
}

/** Parses user input like "1,234.50" strictly. Returns null if not a valid non-negative amount for the currency. */
export function parseAmount(input: string, currency: string): Decimal | null {
  const clean = input.trim().replace(/,/g, "");
  if (!/^\d{1,15}(\.\d+)?$/.test(clean)) return null;
  const d = new Decimal(clean);
  if (d.decimalPlaces() > minorUnits(currency)) return null;
  return d;
}

export const addMoney = (a: MoneyInput, b: MoneyInput) => toDecimal(a).plus(toDecimal(b));
export const subtractMoney = (a: MoneyInput, b: MoneyInput) => toDecimal(a).minus(toDecimal(b));
export const sumMoney = (values: MoneyInput[]) => values.reduce<Decimal>((acc, v) => acc.plus(toDecimal(v)), new Decimal(0));

export function formatMoney(amount: MoneyInput, currency: string, opts: { compact?: boolean } = {}): string {
  const d = toDecimal(amount);
  const digits = minorUnits(currency);
  const fmt = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    currencyDisplay: "code",
    notation: opts.compact ? "compact" : "standard",
    minimumFractionDigits: opts.compact ? 0 : digits,
    maximumFractionDigits: opts.compact ? 1 : digits,
  });
  // Intl accepts exact decimal strings (no float conversion).
  return fmt.format(d.toFixed(opts.compact ? 2 : digits) as unknown as number).replace(/ /g, " ");
}

/**
 * Outstanding balance of an invoice:
 *   total − Σ active allocations of VERIFIED payments − Σ APPROVED credit notes, floored at 0.
 * Pending payments never reduce a balance.
 */
export function computeOutstandingBalance(params: {
  total: MoneyInput;
  verifiedAllocations: MoneyInput[];
  approvedCredits: MoneyInput[];
  currency: string;
}): Decimal {
  const bal = toDecimal(params.total).minus(sumMoney(params.verifiedAllocations)).minus(sumMoney(params.approvedCredits));
  return roundMoney(Decimal.max(bal, 0), params.currency);
}

/** Derived invoice status from balances (draft/void/disputed are workflow states and pass through). */
export function deriveInvoiceStatus(current: string, total: MoneyInput, outstanding: Decimal): string {
  if (current === "draft" || current === "void" || current === "disputed") return current;
  if (outstanding.lte(0)) return "paid";
  if (outstanding.lt(toDecimal(total))) return "partially_paid";
  return "open";
}

export function computeBudgetUtilization(spent: MoneyInput, budget: MoneyInput): string {
  const b = toDecimal(budget);
  if (b.isZero()) return "0.00";
  return toDecimal(spent).div(b).mul(100).toFixed(2);
}

export const computeBudgetVariance = (budget: MoneyInput, spent: MoneyInput) => toDecimal(budget).minus(toDecimal(spent));

/** Convert using an explicit rate (quote per 1 base). Rate lookup lives in src/server/fx.ts. */
export function convertWithRate(amount: MoneyInput, rate: MoneyInput, toCurrency: string): Decimal {
  return roundMoney(toDecimal(amount).mul(toDecimal(rate)), toCurrency, "half_even");
}

export { Decimal };
