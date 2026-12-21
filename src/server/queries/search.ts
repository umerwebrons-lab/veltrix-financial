import "server-only";
import { and, asc, eq, ilike, or } from "drizzle-orm";
import { db } from "@/db";
import { invoices, subscriptions, vendors, webAssets } from "@/db/schema";
import { hasPermission, type UserRole } from "@/lib/rbac";

export type SearchHit = { kind: "vendor" | "subscription" | "invoice" | "domain" | "hosting"; id: string; title: string; detail: string; href: string };

const PER_KIND = 5;
/** Typed text is a literal, never a pattern: % and _ match only themselves. */
const pattern = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** One organization's records whose name or number contains the text, limited to what the role may open. */
export async function searchEverything(organizationId: string, role: UserRole, raw: string): Promise<SearchHit[]> {
  const q = raw.trim().slice(0, 80);
  if (q.length < 2) return [];
  const like = pattern(q), may = (p: Parameters<typeof hasPermission>[1]) => hasPermission(role, p);
  const none = Promise.resolve([] as SearchHit[]);
  const [v, s, i, w] = await Promise.all([
    may("vendor:read") ? db.select({ id: vendors.id, name: vendors.name, status: vendors.status }).from(vendors)
      .where(and(eq(vendors.organizationId, organizationId), ilike(vendors.name, like))).orderBy(asc(vendors.name)).limit(PER_KIND)
      .then((r) => r.map((x): SearchHit => ({ kind: "vendor", id: x.id, title: x.name, detail: x.status === "active" ? "Vendor" : `Vendor, ${x.status}`, href: `/vendors/${x.id}` }))) : none,
    may("subscription:read") ? db.select({ id: subscriptions.id, name: subscriptions.name, vendor: vendors.name, status: subscriptions.status }).from(subscriptions)
      .innerJoin(vendors, eq(vendors.id, subscriptions.vendorId))
      .where(and(eq(subscriptions.organizationId, organizationId), or(ilike(subscriptions.name, like), ilike(vendors.name, like)))).orderBy(asc(subscriptions.name)).limit(PER_KIND)
      .then((r) => r.map((x): SearchHit => ({ kind: "subscription", id: x.id, title: x.name, detail: `Subscription from ${x.vendor}, ${x.status.replace(/_/g, " ")}`, href: `/subscriptions/${x.id}` }))) : none,
    may("invoice:read") ? db.select({ id: invoices.id, number: invoices.invoiceNumber, vendor: vendors.name }).from(invoices)
      .innerJoin(vendors, eq(vendors.id, invoices.vendorId))
      .where(and(eq(invoices.organizationId, organizationId), or(ilike(invoices.invoiceNumber, like), ilike(vendors.name, like)))).orderBy(asc(invoices.invoiceNumber)).limit(PER_KIND)
      .then((r) => r.map((x): SearchHit => ({ kind: "invoice", id: x.id, title: x.number, detail: `Invoice from ${x.vendor}`, href: `/invoices/${x.id}` }))) : none,
    may("subscription:read") ? db.select({ id: webAssets.id, name: webAssets.name, kind: webAssets.kind, provider: webAssets.provider }).from(webAssets)
      .where(and(eq(webAssets.organizationId, organizationId), or(ilike(webAssets.name, like), ilike(webAssets.provider, like)))).orderBy(asc(webAssets.name)).limit(PER_KIND)
      .then((r) => r.map((x): SearchHit => ({ kind: x.kind, id: x.id, title: x.name, detail: `${x.kind === "domain" ? "Domain" : "Hosting"} at ${x.provider}`, href: `/domains/${x.id}` }))) : none,
  ]);
  return [...v, ...s, ...i, ...w];
}
