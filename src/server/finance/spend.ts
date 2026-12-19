import { and, eq, exists, gte, inArray, isNotNull, isNull, lte, notInArray, or, sql, type SQL } from "drizzle-orm";
import { db, type DbOrTx } from "@/db";
import { creditNotes, invoices, paymentAllocations, payments, refunds, renewalOccurrences, subscriptions, vendors, webAssets } from "@/db/schema";
import { expectedCharges } from "@/lib/web-assets";
import { type Decimal, minorUnits, sumMoney, toDecimal } from "@/lib/money";
import { invoiceBalanceSql, payableInvoiceSql } from "./balances";
import { loadRates, type Rate, type RateBook } from "./fx";

/**
 * Spend as a flat list of entries, the one source for every report and budget (FINANCIAL_RULES 8, 11).
 * All breakdowns add up the same entries, so they always agree with each other to the cent.
 */
export type SpendKind = "payment" | "refund" | "invoice" | "credit" | "renewal" | "balance" | "asset";
export type SpendEntry = {
  kind: SpendKind;
  /** The record it came from (payment, invoice or renewal), for links. */
  sourceId: string;
  date: string;
  currency: string;
  /** Signed: refunds and credits are negative. */
  amount: Decimal;
  /** In the organization's base currency; null when no exchange rate was recorded for that date. */
  base: Decimal | null;
  rate: Rate | null;
  /** Null only for domains and hosting, which carry a provider name instead. */
  vendorId: string | null;
  subscriptionId: string | null;
  categoryId: string | null;
  departmentId: string | null;
  invoiceNumber: string | null;
  asset?: { name: string; provider: string };
};
export type Org = { organizationId: string; baseCurrency: string };
type Raw = Omit<SpendEntry, "base" | "rate">;

const price = (rates: RateBook, e: Raw, on = e.date): SpendEntry => {
  const c = rates.convert(e.amount, e.currency, on);
  return { ...e, base: c?.amount ?? null, rate: c?.rate ?? null };
};

/** What something was for: the invoice's own category, else its subscription's, else the vendor's default. */
const categorySql = sql<string | null>`COALESCE(${invoices.categoryId}, ${subscriptions.categoryId}, ${vendors.defaultCategoryId})`;

/** Splits an amount in proportion to `weights`, to the currency's smallest unit, without losing a cent. */
export function splitAmount(amount: Decimal, weights: Decimal[], currency: string): Decimal[] {
  const total = sumMoney(weights);
  let left = amount;
  return weights.map((w, i) => {
    const part = i === weights.length - 1 || total.isZero() ? left : amount.mul(w).div(total).toDecimalPlaces(minorUnits(currency));
    left = left.minus(part);
    return part;
  });
}

/** Money that really moved: verified payments by payment date, minus confirmed refunds by refund date. */
export async function paidEntries(org: Org, from: string, to: string, opts: { rates?: RateBook; conn?: DbOrTx } = {}): Promise<SpendEntry[]> {
  const conn = opts.conn ?? db;
  const inRange = and(gte(payments.paymentDate, from), lte(payments.paymentDate, to));
  const refundInRange = and(eq(refunds.status, "confirmed"), gte(refunds.refundDate, from), lte(refunds.refundDate, to));
  const relevant = and(eq(payments.organizationId, org.organizationId), eq(payments.status, "verified"),
    or(inRange, exists(conn.select({ x: sql`1` }).from(refunds).where(and(eq(refunds.paymentId, payments.id), refundInRange)))));

  const rates = opts.rates ?? await loadRates(org.organizationId, org.baseCurrency, conn);
  const rows = await conn.select({
    id: payments.id, date: payments.paymentDate, currency: payments.currencyCode, amount: payments.amount, vendorId: payments.vendorId, defaultCategoryId: vendors.defaultCategoryId,
  }).from(payments).innerJoin(vendors, eq(vendors.id, payments.vendorId)).where(relevant).orderBy(payments.paymentDate, payments.createdAt);
  const allocations = await conn.select({
    paymentId: paymentAllocations.paymentId, amount: paymentAllocations.amount, invoiceNumber: invoices.invoiceNumber,
    subscriptionId: invoices.subscriptionId, categoryId: categorySql, departmentId: subscriptions.departmentId,
  }).from(paymentAllocations)
    .innerJoin(payments, eq(payments.id, paymentAllocations.paymentId))
    .innerJoin(invoices, eq(invoices.id, paymentAllocations.invoiceId))
    .innerJoin(vendors, eq(vendors.id, invoices.vendorId))
    .leftJoin(subscriptions, eq(subscriptions.id, invoices.subscriptionId))
    .where(and(relevant, isNull(paymentAllocations.reversedAt))).orderBy(paymentAllocations.createdAt, paymentAllocations.id);
  const back = await conn.select({ paymentId: refunds.paymentId, amount: refunds.amount, date: refunds.refundDate }).from(refunds)
    .where(and(eq(refunds.organizationId, org.organizationId), refundInRange)).orderBy(refunds.refundDate, refunds.createdAt);

  const byPayment = Map.groupBy(allocations, (a) => a.paymentId);
  const refundsOf = Map.groupBy(back, (r) => r.paymentId);
  const out: SpendEntry[] = [];
  for (const p of rows) {
    const base = { sourceId: p.id, currency: p.currency, vendorId: p.vendorId };
    const parts = (byPayment.get(p.id) ?? []).map((a) => ({ ...a, amount: toDecimal(a.amount) }));
    const rest = toDecimal(p.amount).minus(sumMoney(parts.map((a) => a.amount)));
    // Paid to the vendor but not (yet) matched to an invoice: still spend, just without the detail.
    if (rest.gt(0)) parts.push({ paymentId: p.id, amount: rest, invoiceNumber: null as never, subscriptionId: null, categoryId: p.defaultCategoryId, departmentId: null });
    const detail = (a: (typeof parts)[number]) => ({ invoiceNumber: a.invoiceNumber, subscriptionId: a.subscriptionId, categoryId: a.categoryId, departmentId: a.departmentId });
    if (p.date >= from && p.date <= to) for (const a of parts) out.push(price(rates, { ...base, kind: "payment", date: p.date, amount: a.amount, ...detail(a) }));
    // A refund belongs to whatever the payment was for, in the same proportions.
    for (const r of refundsOf.get(p.id) ?? []) {
      splitAmount(toDecimal(r.amount), parts.map((a) => a.amount), p.currency).forEach((part, i) => {
        if (!part.isZero()) out.push(price(rates, { ...base, kind: "refund", date: r.date, amount: part.neg(), ...detail(parts[i]!) }));
      });
    }
  }
  return out;
}

const invoiceColumns = {
  id: invoices.id, date: invoices.invoiceDate, currency: invoices.currencyCode, amount: invoices.totalAmount, vendorId: invoices.vendorId, number: invoices.invoiceNumber,
  subscriptionId: invoices.subscriptionId, categoryId: categorySql, departmentId: subscriptions.departmentId,
};
const invoiceRows = (conn: DbOrTx, where: SQL | undefined) => conn.select({ ...invoiceColumns, dueDate: invoices.dueDate, balance: invoiceBalanceSql }).from(invoices)
  .innerJoin(vendors, eq(vendors.id, invoices.vendorId)).leftJoin(subscriptions, eq(subscriptions.id, invoices.subscriptionId)).where(where);

/** What vendors billed: approved invoices by invoice date, minus approved credit notes by issue date. */
export async function billedEntries(org: Org, from: string, to: string): Promise<SpendEntry[]> {
  const rates = await loadRates(org.organizationId, org.baseCurrency);
  const rows = await invoiceRows(db, and(eq(invoices.organizationId, org.organizationId), isNotNull(invoices.approvedAt), notInArray(invoices.status, ["draft", "void"]),
    gte(invoices.invoiceDate, from), lte(invoices.invoiceDate, to))).orderBy(invoices.invoiceDate, invoices.createdAt);
  const credits = await db.select({
    id: creditNotes.id, invoiceId: creditNotes.invoiceId, date: creditNotes.issueDate, currency: creditNotes.currencyCode, amount: creditNotes.amount, vendorId: creditNotes.vendorId,
    number: invoices.invoiceNumber, subscriptionId: invoices.subscriptionId, categoryId: categorySql, departmentId: subscriptions.departmentId,
  }).from(creditNotes).innerJoin(vendors, eq(vendors.id, creditNotes.vendorId)).leftJoin(invoices, eq(invoices.id, creditNotes.invoiceId))
    .leftJoin(subscriptions, eq(subscriptions.id, invoices.subscriptionId))
    .where(and(eq(creditNotes.organizationId, org.organizationId), eq(creditNotes.status, "approved"), gte(creditNotes.issueDate, from), lte(creditNotes.issueDate, to)));
  return [
    ...rows.map((i) => price(rates, { kind: "invoice", sourceId: i.id, date: i.date, currency: i.currency, amount: toDecimal(i.amount), vendorId: i.vendorId, subscriptionId: i.subscriptionId, categoryId: i.categoryId, departmentId: i.departmentId, invoiceNumber: i.number })),
    ...credits.map((c) => price(rates, { kind: "credit", sourceId: c.invoiceId ?? c.id, date: c.date, currency: c.currency, amount: toDecimal(c.amount).neg(), vendorId: c.vendorId, subscriptionId: c.subscriptionId, categoryId: c.categoryId, departmentId: c.departmentId, invoiceNumber: c.number })),
  ].sort((a, b) => a.date.localeCompare(b.date));
}

/** Approved invoices still waiting to be paid: the open balance, at today's rate, due on or before `to`. */
export async function owedEntries(org: Org, to: string, today: string, opts: { rates?: RateBook; conn?: DbOrTx } = {}): Promise<SpendEntry[]> {
  const conn = opts.conn ?? db;
  const rates = opts.rates ?? await loadRates(org.organizationId, org.baseCurrency, conn);
  const rows = await invoiceRows(conn, and(eq(invoices.organizationId, org.organizationId), payableInvoiceSql, lte(sql`COALESCE(${invoices.dueDate}, ${invoices.invoiceDate})`, to)));
  return rows.map((i) => price(rates, { kind: "balance", sourceId: i.id, date: i.dueDate ?? i.date, currency: i.currency, amount: toDecimal(i.balance), vendorId: i.vendorId, subscriptionId: i.subscriptionId, categoryId: i.categoryId, departmentId: i.departmentId, invoiceNumber: i.number }, today));
}

/** Still only expected: scheduled, awaiting approval or confirmed, without an invoice yet. */
export const stillExpected = and(inArray(renewalOccurrences.status, ["scheduled", "awaiting_approval", "renewed"]), isNull(renewalOccurrences.linkedInvoiceId))!;

/** Renewals (subscriptions, domains, hosting) expected between two dates, at the latest recorded rate. A forecast, never mixed with paid or billed. */
export async function forecastEntries(org: Org, from: string, to: string, today: string, opts: { rates?: RateBook; conn?: DbOrTx } = {}): Promise<SpendEntry[]> {
  const conn = opts.conn ?? db;
  const rates = opts.rates ?? await loadRates(org.organizationId, org.baseCurrency, conn);
  const rows = await conn.select({
    id: renewalOccurrences.id, date: renewalOccurrences.scheduledDate, currency: renewalOccurrences.currencyCode, amount: renewalOccurrences.expectedAmount,
    vendorId: subscriptions.vendorId, subscriptionId: subscriptions.id, categoryId: sql<string | null>`COALESCE(${subscriptions.categoryId}, ${vendors.defaultCategoryId})`, departmentId: subscriptions.departmentId,
  }).from(renewalOccurrences).innerJoin(subscriptions, eq(subscriptions.id, renewalOccurrences.subscriptionId)).innerJoin(vendors, eq(vendors.id, subscriptions.vendorId))
    .where(and(eq(renewalOccurrences.organizationId, org.organizationId), stillExpected, gte(renewalOccurrences.scheduledDate, from), lte(renewalOccurrences.scheduledDate, to)))
    .orderBy(renewalOccurrences.scheduledDate);
  const assets = await conn.select().from(webAssets).where(and(eq(webAssets.organizationId, org.organizationId), eq(webAssets.status, "active"), lte(webAssets.expiresOn, to)));
  const at = (date: string) => (today < date ? today : date);
  return [...rows.map((r) => price(rates, { kind: "renewal", sourceId: r.id, date: r.date, currency: r.currency, amount: toDecimal(r.amount), vendorId: r.vendorId, subscriptionId: r.subscriptionId, categoryId: r.categoryId, departmentId: r.departmentId, invoiceNumber: null }, at(r.date))),
  ...assets.flatMap((a) => expectedCharges(a, from, to, today).map((date) => price(rates, {
    kind: "asset", sourceId: a.id, date, currency: a.currencyCode, amount: toDecimal(a.renewalCost), vendorId: null, subscriptionId: null, categoryId: null, departmentId: null, invoiceNumber: null,
    asset: { name: a.name, provider: a.provider },
  }, at(date)))),
  ].sort((a, b) => a.date.localeCompare(b.date));
}

/** Converted total. Entries without a rate are left out here and must be shown through `unconverted`. */
export const totalOf = (entries: SpendEntry[]): Decimal => sumMoney(entries.map((e) => e.base));

/** Amounts that couldn't be converted, per currency. */
export function unconverted(entries: SpendEntry[]): { currency: string; amount: string; count: number; since: string }[] {
  return [...Map.groupBy(entries.filter((e) => !e.base), (e) => e.currency)].map(([currency, es]) => ({
    currency, amount: sumMoney(es.map((e) => e.amount)).toString(), count: es.length, since: es.reduce((m, e) => (e.date < m ? e.date : m), es[0]!.date),
  })).sort((a, b) => a.currency.localeCompare(b.currency));
}
