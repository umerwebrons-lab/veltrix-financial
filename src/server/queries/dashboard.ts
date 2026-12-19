import "server-only";
import { and, eq, gte, lte, lt, sql, inArray, asc, desc } from "drizzle-orm";
import { db } from "@/db";
import { invoices, memberships, payments, refunds, renewalOccurrences, subscriptions, vendors, webAssets } from "@/db/schema";
import { invoiceBalanceSql, payableInvoiceSql } from "@/server/finance/balances";
import { stillExpected } from "@/server/finance/spend";
import { addDaysIso, monthStart } from "@/lib/dates";
import type { SessionContext } from "@/lib/auth/service";
import type { UserRole } from "@/lib/rbac";
import { sumMoney, toDecimal } from "@/lib/money";
import { assetState, expectedCharges } from "@/lib/web-assets";

/** Active members per access level. */
export async function countMembersByRole(org: string): Promise<Partial<Record<UserRole, number>>> {
  const rows = await db.select({ role: memberships.role, n: sql<number>`COUNT(*)`.mapWith(Number) }).from(memberships)
    .where(and(eq(memberships.organizationId, org), eq(memberships.status, "active"))).groupBy(memberships.role);
  return Object.fromEntries(rows.map((r) => [r.role, r.n]));
}

export type CurrencyAmount = { currency: string; amount: string };

/** Everything on the dashboard, in the org's base currency. Other currencies are reported separately, never silently converted. */
export async function getDashboard(s: SessionContext, today: string) {
  const org = s.organizationId;
  const base = s.baseCurrency;
  const from = addDaysIso(today, -45);
  const to = addDaysIso(today, 45);

  const [paidMonth, refundsMonth, outstanding, forecast30, activeSubs, horizonPaid, horizonForecast, renewals, overdue, recentPayments, assets] = await Promise.all([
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
      .where(and(eq(renewalOccurrences.organizationId, org), stillExpected,
        gte(renewalOccurrences.scheduledDate, today), lte(renewalOccurrences.scheduledDate, addDaysIso(today, 30))))
      .groupBy(renewalOccurrences.currencyCode),
    db.select({ n: sql<number>`COUNT(*)`.mapWith(Number) }).from(subscriptions)
      .where(and(eq(subscriptions.organizationId, org), inArray(subscriptions.status, ["active", "trial"]))),
    db.select({ day: payments.paymentDate, amount: sql<string>`SUM(${payments.amount})` }).from(payments)
      .where(and(eq(payments.organizationId, org), eq(payments.status, "verified"), eq(payments.currencyCode, base), gte(payments.paymentDate, from), lte(payments.paymentDate, today)))
      .groupBy(payments.paymentDate),
    db.select({ day: renewalOccurrences.scheduledDate, amount: sql<string>`SUM(${renewalOccurrences.expectedAmount})` }).from(renewalOccurrences)
      .where(and(eq(renewalOccurrences.organizationId, org), eq(renewalOccurrences.currencyCode, base), stillExpected,
        gte(renewalOccurrences.scheduledDate, today), lte(renewalOccurrences.scheduledDate, to)))
      .groupBy(renewalOccurrences.scheduledDate),
    db.select({
      id: renewalOccurrences.id, date: renewalOccurrences.scheduledDate, noticeDeadline: renewalOccurrences.noticeDeadline,
      amount: renewalOccurrences.expectedAmount, currency: renewalOccurrences.currencyCode, status: renewalOccurrences.status,
      subscriptionId: subscriptions.id, subscription: subscriptions.name, vendor: vendors.name,
    }).from(renewalOccurrences)
      .innerJoin(subscriptions, eq(subscriptions.id, renewalOccurrences.subscriptionId))
      .innerJoin(vendors, eq(vendors.id, subscriptions.vendorId))
      .where(and(eq(renewalOccurrences.organizationId, org), stillExpected, gte(renewalOccurrences.scheduledDate, today), lte(renewalOccurrences.scheduledDate, addDaysIso(today, 365))))
      .orderBy(asc(renewalOccurrences.scheduledDate), asc(subscriptions.name)).limit(1000),
    db.select({
      id: invoices.id, number: invoices.invoiceNumber, dueDate: invoices.dueDate, currency: invoices.currencyCode,
      balance: invoiceBalanceSql, vendor: vendors.name,
    }).from(invoices)
      .innerJoin(vendors, eq(vendors.id, invoices.vendorId))
      .where(and(eq(invoices.organizationId, org), payableInvoiceSql, lt(invoices.dueDate, today)))
      .orderBy(asc(invoices.dueDate)).limit(6),
    db.select({ id: payments.id, date: payments.paymentDate, amount: payments.amount, currency: payments.currencyCode, vendor: vendors.name,
      invoices: sql<string | null>`(SELECT string_agg(i.invoice_number, ', ' ORDER BY i.invoice_number) FROM payment_allocations pa JOIN invoices i ON i.id = pa.invoice_id
        WHERE pa.payment_id = "payments"."id" AND pa.reversed_at IS NULL)`,
    }).from(payments).innerJoin(vendors, eq(vendors.id, payments.vendorId))
      .where(and(eq(payments.organizationId, org), eq(payments.status, "verified")))
      .orderBy(desc(payments.paymentDate), desc(payments.createdAt)).limit(6),
    db.select().from(webAssets).where(and(eq(webAssets.organizationId, org), eq(webAssets.status, "active"), lte(webAssets.expiresOn, addDaysIso(today, 365)))),
  ]);

  // Domains and hosting are expected costs too. Their dates are computed, since they have no billing schedule of their own.
  const charges = assets.flatMap((a) => expectedCharges(a, today, to, today).map((day) => ({ day, currency: a.currencyCode, amount: a.renewalCost })));
  const next30 = charges.filter((c) => c.day <= addDaysIso(today, 30));
  const forecast = [...forecast30, ...next30];
  const horizonByDay = [...Map.groupBy([...horizonForecast, ...charges.filter((c) => c.currency === base)], (p) => p.day)]
    .map(([day, ps]) => ({ day, amount: sumMoney(ps.map((p) => p.amount)).toString() }));
  const upcoming = [
    ...renewals.map((r) => ({ id: r.id, kind: "renewal" as const, href: `/renewals/${r.id}`, date: r.date, name: r.subscription, vendor: r.vendor, amount: r.amount, currency: r.currency, status: r.status as string, noticeDeadline: r.noticeDeadline, autoRenew: true })),
    ...assets.filter((a) => a.expiresOn >= today).map((a) => ({ id: a.id, kind: a.kind, href: `/domains?q=${encodeURIComponent(a.name)}`, date: a.expiresOn, name: a.name, vendor: a.provider, amount: a.renewalCost, currency: a.currencyCode, status: "scheduled", noticeDeadline: a.expiresOn, autoRenew: a.autoRenew })),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));

  const pick = (rows: { currency: string; amount: string | null }[]) => sumMoney(rows.filter((r) => r.currency === base).map((r) => r.amount)).toString();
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
      forecast30: pick(forecast),
      lapsed: assets.filter((a) => ["expired", "check"].includes(assetState(a, today))).length,
      activeSubscriptions: activeSubs[0]?.n ?? 0,
      otherCurrencies: [...new Set([...others(paidMonth), ...others(outstanding), ...others(forecast)])],
    },
    horizon: { from, today, to, paid: horizonPaid, forecast: horizonByDay },
    upcoming,
    overdue: overdue.filter((o) => toDecimal(o.balance).gt(0)),
    recentPayments,
  };
}
