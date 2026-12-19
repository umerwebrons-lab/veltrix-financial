import "server-only";
import { and, asc, desc, eq, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { subscriptions, subscriptionTerms, subscriptionPrices, vendors, categories, departments, users, invoices } from "@/db/schema";
import { invoiceBalanceSql } from "@/server/finance/balances";

export const SUBSCRIPTION_FILTERS = {
  current: ["trial", "active", "paused"],
  ended: ["cancelled", "expired"],
  archived: ["archived"],
} as const;
export type SubscriptionFilter = keyof typeof SUBSCRIPTION_FILTERS;

export async function listSubscriptions(org: string, opts: { filter?: SubscriptionFilter; q?: string; vendorId?: string } = {}) {
  const statuses = SUBSCRIPTION_FILTERS[opts.filter ?? "current"];
  const q = opts.q?.trim().slice(0, 100).replace(/[%_\\]/g, "\\$&");
  return db.select({
    id: subscriptions.id, name: subscriptions.name, status: subscriptions.status, planName: subscriptions.planName, seats: subscriptions.seats,
    renewalMode: subscriptions.renewalMode, vendorId: vendors.id, vendor: vendors.name, category: categories.name, department: departments.name,
    owner: users.name, billingCycle: subscriptionTerms.billingCycle, intervalUnit: subscriptionTerms.intervalUnit, intervalCount: subscriptionTerms.intervalCount,
    anchorDate: subscriptionTerms.anchorDate, amount: subscriptionPrices.amount, currency: subscriptionPrices.currencyCode,
    trialEndDate: subscriptions.trialEndDate, cancellationEffectiveDate: subscriptions.cancellationEffectiveDate,
  }).from(subscriptions)
    .innerJoin(vendors, eq(vendors.id, subscriptions.vendorId))
    .leftJoin(categories, eq(categories.id, subscriptions.categoryId))
    .leftJoin(departments, eq(departments.id, subscriptions.departmentId))
    .leftJoin(users, eq(users.id, subscriptions.ownerId))
    .leftJoin(subscriptionTerms, and(eq(subscriptionTerms.subscriptionId, subscriptions.id), isNull(subscriptionTerms.effectiveTo)))
    .leftJoin(subscriptionPrices, and(eq(subscriptionPrices.subscriptionId, subscriptions.id), isNull(subscriptionPrices.effectiveTo)))
    .where(and(
      eq(subscriptions.organizationId, org),
      inArray(subscriptions.status, [...statuses]),
      opts.vendorId ? eq(subscriptions.vendorId, opts.vendorId) : undefined,
      q ? or(ilike(subscriptions.name, `%${q}%`), ilike(vendors.name, `%${q}%`), ilike(subscriptions.planName, `%${q}%`)) : undefined,
    ))
    .orderBy(asc(vendors.name), asc(subscriptions.name))
    .limit(500);
}

export async function getSubscriptionDetail(org: string, id: string) {
  const [row] = await db.select({
    sub: subscriptions, vendor: { id: vendors.id, name: vendors.name }, category: categories.name, department: departments.name,
    owner: { id: users.id, name: users.name },
  }).from(subscriptions)
    .innerJoin(vendors, eq(vendors.id, subscriptions.vendorId))
    .leftJoin(categories, eq(categories.id, subscriptions.categoryId))
    .leftJoin(departments, eq(departments.id, subscriptions.departmentId))
    .leftJoin(users, eq(users.id, subscriptions.ownerId))
    .where(and(eq(subscriptions.id, id), eq(subscriptions.organizationId, org)));
  if (!row) return null;
  const [terms, prices, invs] = await Promise.all([
    db.select().from(subscriptionTerms).where(and(eq(subscriptionTerms.subscriptionId, id), eq(subscriptionTerms.organizationId, org))).orderBy(desc(subscriptionTerms.effectiveFrom)),
    db.select().from(subscriptionPrices).where(and(eq(subscriptionPrices.subscriptionId, id), eq(subscriptionPrices.organizationId, org))).orderBy(desc(subscriptionPrices.effectiveFrom), desc(subscriptionPrices.createdAt)),
    db.select({
      id: invoices.id, invoiceNumber: invoices.invoiceNumber, invoiceDate: invoices.invoiceDate, currency: invoices.currencyCode,
      total: invoices.totalAmount, status: invoices.status, balance: invoiceBalanceSql,
    }).from(invoices).where(and(eq(invoices.subscriptionId, id), eq(invoices.organizationId, org))).orderBy(desc(invoices.invoiceDate)).limit(24),
  ]);
  return { ...row, terms, prices, invoices: invs, currentTerm: terms.find((t) => !t.effectiveTo) ?? null, currentPrice: prices.find((p) => !p.effectiveTo) ?? null };
}

export async function listSubscriptionOptions(org: string) {
  return db.select({ id: subscriptions.id, name: subscriptions.name, vendorId: subscriptions.vendorId }).from(subscriptions)
    .where(and(eq(subscriptions.organizationId, org), inArray(subscriptions.status, ["trial", "active", "paused", "cancelled", "expired"])))
    .orderBy(asc(subscriptions.name));
}

export const countSubscriptions = (org: string) =>
  db.select({ status: subscriptions.status, n: sql<number>`COUNT(*)`.mapWith(Number) }).from(subscriptions).where(eq(subscriptions.organizationId, org)).groupBy(subscriptions.status);
