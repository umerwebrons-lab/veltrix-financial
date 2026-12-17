import "server-only";
import { and, asc, desc, eq, ilike, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { vendors, vendorAliases, categories, subscriptions, invoices } from "@/db/schema";
import { invoiceBalanceSql, payableInvoiceSql } from "@/server/finance/balances";

export async function listVendors(org: string, opts: { q?: string; status?: "active" | "archived" } = {}) {
  const q = opts.q?.trim().slice(0, 100);
  return db.select({
    id: vendors.id, name: vendors.name, website: vendors.website, defaultCurrency: vendors.defaultCurrency, status: vendors.status,
    category: categories.name,
    activeSubscriptions: sql<number>`(SELECT COUNT(*) FROM subscriptions s WHERE s.vendor_id = "vendors"."id" AND s.status IN ('active','trial','paused'))`.mapWith(Number),
    openInvoices: sql<number>`(SELECT COUNT(*) FROM invoices i WHERE i.vendor_id = "vendors"."id" AND i.status IN ('open','partially_paid','disputed'))`.mapWith(Number),
  }).from(vendors)
    .leftJoin(categories, eq(categories.id, vendors.defaultCategoryId))
    .where(and(
      eq(vendors.organizationId, org),
      eq(vendors.status, opts.status ?? "active"),
      q ? or(ilike(vendors.name, `%${q.replace(/[%_\\]/g, "\\$&")}%`),
        sql`EXISTS (SELECT 1 FROM vendor_aliases va WHERE va.vendor_id = "vendors"."id" AND va.alias ILIKE ${`%${q.replace(/[%_\\]/g, "\\$&")}%`})`) : undefined,
    ))
    .orderBy(asc(vendors.name))
    .limit(500);
}

export async function getVendorDetail(org: string, id: string) {
  const [v] = await db.select().from(vendors).where(and(eq(vendors.id, id), eq(vendors.organizationId, org)));
  if (!v) return null;
  const [aliases, subs, invs, balances] = await Promise.all([
    db.select({ id: vendorAliases.id, alias: vendorAliases.alias }).from(vendorAliases).where(eq(vendorAliases.vendorId, id)).orderBy(asc(vendorAliases.alias)),
    db.select({ id: subscriptions.id, name: subscriptions.name, status: subscriptions.status, planName: subscriptions.planName })
      .from(subscriptions).where(and(eq(subscriptions.vendorId, id), eq(subscriptions.organizationId, org))).orderBy(asc(subscriptions.name)),
    db.select({
      id: invoices.id, invoiceNumber: invoices.invoiceNumber, invoiceDate: invoices.invoiceDate, dueDate: invoices.dueDate,
      currency: invoices.currencyCode, total: invoices.totalAmount, status: invoices.status, balance: invoiceBalanceSql,
    }).from(invoices).where(and(eq(invoices.vendorId, id), eq(invoices.organizationId, org))).orderBy(desc(invoices.invoiceDate)).limit(25),
    db.select({ currency: invoices.currencyCode, amount: sql<string>`SUM(${invoiceBalanceSql})` }).from(invoices)
      .where(and(eq(invoices.vendorId, id), eq(invoices.organizationId, org), payableInvoiceSql)).groupBy(invoices.currencyCode),
  ]);
  return { vendor: v, aliases, subscriptions: subs, invoices: invs, outstanding: balances };
}
