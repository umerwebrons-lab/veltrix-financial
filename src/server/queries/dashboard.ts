import "server-only";
import { and, eq, gte, lte, lt, sql, inArray, asc } from "drizzle-orm";
import { db } from "@/db";
import { invoices, payments, refunds, renewalOccurrences, subscriptions, vendors } from "@/db/schema";
import { invoiceBalanceSql, payableInvoiceSql } from "@/server/finance/balances";
import { addDaysIso, monthStart } from "@/lib/dates";
import type { SessionContext } from "@/lib/auth/service";
import { toDecimal } from "@/lib/money";

export type CurrencyAmount = { currency: string; amount: string };

/** Everything on the dashboard, in the org's base currency. Other currencies are reported separately, never silently converted. */
export async function getDashboard(s: SessionContext, today: string) {
  const org = s.organizationId;
  const base = s.baseCurrency;
  const from = addDaysIso(today, -45);
  const to = addDaysIso(today, 45);

  const [paidMonth, refundsMonth, outstanding, forecast30, activeSubs, horizonPaid, horizonForecast, upcoming, overdue] = await Promise.all([
    db.select({ currency: payments.currencyCode, amount: sql<string>`SUM(${payments.amount})` })
      .from(payments)
      .where(and(eq(payments.organizationId, org), eq(payments.status, "verified"), gte(payments.paymentDate, monthStart(today)), lte(payments.paymentDate, today)))
      .groupBy(payments.currencyCode),
    db.select({ currency: refunds.currencyCode, amount: sql<string>`SUM(${refunds.amount})` })
      .from(refunds)
      .where(and(eq(refunds.organizationId, org), eq(refunds.status, "confirmed"), gte(refunds.refundDate, monthStart(today)), lte(refunds.refundDate, today)))
      .groupBy(refunds.currencyCode),
    db.select({
      currency: invoices.currencyCode,
      amount: sql<string>`SUM(${invoiceBalanceSql})`,
      overdue: sql<string>`SUM(CASE WHEN ${invoices.dueDate} < ${today} THEN ${invoiceBalanceSql} ELSE 0 END)`,
      overdueCount: sql<number>`COUNT(*) FILTER (WHERE ${invoices.dueDate} < ${today})`.mapWith(Number),
    }).from(invoices).where(and(eq(invoices.organizationId, org), payableInvoiceSql)).groupBy(invoices.currencyCode),
    db.select({ currency: renewalOccurrences.currencyCode, amount: sql<string>`SUM(${renewalOccurrences.expectedAmount})` })
      .from(renewalOccurrences)
      .where(and(eq(renewalOccurrences.organizationId, org), inArray(renewalOccurrences.status, ["scheduled", "awaiting_approval"]),
        gte(renewalOccurrences.scheduledDate, today), lte(renewalOccurrences.scheduledDate, addDaysIso(today, 30))))
      .groupBy(renewalOccurrences.currencyCode),
    db.select({ n: sql<number>`COUNT(*)`.mapWith(Number) }).from(subscriptions)
      .where(and(eq(subscriptions.organizationId, org), inArray(subscriptions.status, ["active", "trial"]))),
    db.select({ day: payments.paymentDate, amount: sql<string>`SUM(${payments.amount})` }).from(payments)
      .where(and(eq(payments.organizationId, org), eq(payments.status, "verified"), eq(payments.currencyCode, base), gte(payments.paymentDate, from), lte(payments.paymentDate, today)))
      .groupBy(payments.paymentDate),
    db.select({ day: renewalOccurrences.scheduledDate, amount: sql<string>`SUM(${renewalOccurrences.expectedAmount})` }).from(renewalOccurrences)
      .where(and(eq(renewalOccurrences.organizationId, org), eq(renewalOccurrences.currencyCode, base), inArray(renewalOccurrences.status, ["scheduled", "awaiting_approval"]),
        gte(renewalOccurrences.scheduledDate, today), lte(renewalOccurrences.scheduledDate, to)))
      .groupBy(renewalOccurrences.scheduledDate),
    db.select({
      id: renewalOccurrences.id, date: renewalOccurrences.scheduledDate, noticeDeadline: renewalOccurrences.noticeDeadline,
      amount: renewalOccurrences.expectedAmount, currency: renewalOccurrences.currencyCode, status: renewalOccurrences.status,
      subscriptionId: subscriptions.id, subscription: subscriptions.name, vendor: vendors.name,
    }).from(renewalOccurrences)
      .innerJoin(subscriptions, eq(subscriptions.id, renewalOccurrences.subscriptionId))
      .innerJoin(vendors, eq(vendors.id, subscriptions.vendorId))
      .where(and(eq(renewalOccurrences.organizationId, org), inArray(renewalOccurrences.status, ["scheduled", "awaiting_approval"]), gte(renewalOccurrences.scheduledDate, today)))
      .orderBy(asc(renewalOccurrences.scheduledDate)).limit(6),
    db.select({
      id: invoices.id, number: invoices.invoiceNumber, dueDate: invoices.dueDate, currency: invoices.currencyCode,
      balance: invoiceBalanceSql, vendor: vendors.name,
    }).from(invoices)
      .innerJoin(vendors, eq(vendors.id, invoices.vendorId))
      .where(and(eq(invoices.organizationId, org), payableInvoiceSql, lt(invoices.dueDate, today)))
      .orderBy(asc(invoices.dueDate)).limit(6),
  ]);

  const pick = (rows: { currency: string; amount: string | null }[]) => rows.find((r) => r.currency === base)?.amount ?? "0";
  const others = (rows: { currency: string }[]) => rows.filter((r) => r.currency !== base).map((r) => r.currency);
  const outBase = outstanding.find((r) => r.currency === base);

  return {
    base,
    position: {
      paidThisMonth: pick(paidMonth),
      refundsThisMonth: pick(refundsMonth),
      outstanding: outBase?.amount ?? "0",
      overdue: outBase?.overdue ?? "0",
      overdueCount: outstanding.reduce((n, r) => n + r.overdueCount, 0),
      forecast30: pick(forecast30),
      activeSubscriptions: activeSubs[0]?.n ?? 0,
      otherCurrencies: [...new Set([...others(paidMonth), ...others(outstanding), ...others(forecast30)])],
    },
    horizon: { from, today, to, paid: horizonPaid, forecast: horizonForecast },
    upcoming,
    overdue: overdue.filter((o) => toDecimal(o.balance).gt(0)),
  };
}
