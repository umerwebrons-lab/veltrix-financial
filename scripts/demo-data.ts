// Fills an EMPTY organization with made-up data, to try the dashboard and reports without real figures.
// Usage: npm run demo -- --slug acme   (accept the owner invitation first)
import { parseArgs } from "node:util";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { memberships, organizations, users, vendors } from "@/db/schema";
import { addDaysIso, monthStart, todayInTz } from "@/lib/dates";
import { addMonthsIso } from "@/lib/periods";
import { createBudget } from "@/server/domain/budgets";
import type { Actor } from "@/server/domain/common";
import { createInvoice } from "@/server/domain/invoices";
import { createReference } from "@/server/domain/reference";
import { changeLifecycle, createSubscription } from "@/server/domain/subscriptions";
import { createVendor } from "@/server/domain/vendors";
import { createWebAsset } from "@/server/domain/web-assets";

/** vendor, service, category, cycle, price per bill, day of the month, then changes by number of months ago. */
type Plan = { vendor: string; name: string; category: string; cycle: "monthly" | "annual"; amount: string; day: number; was?: string; until?: number; since?: number; annualMonthsAgo?: number };
const PLANS: Plan[] = [
  { vendor: "Northwind Cloud", name: "Northwind Compute", category: "Infrastructure", cycle: "monthly", amount: "412.60", was: "355.20", day: 3 },
  { vendor: "Meetly", name: "Meetly Business", category: "Communication", cycle: "monthly", amount: "149.90", was: "189.90", day: 5 },
  { vendor: "Inkwell", name: "Inkwell Design", category: "Design", cycle: "monthly", amount: "74.97", day: 2 },
  { vendor: "Tasklane", name: "Tasklane Teams", category: "Productivity", cycle: "monthly", amount: "96.00", day: 1, until: 1 },
  { vendor: "Ledgerly", name: "Ledgerly Books", category: "Finance", cycle: "monthly", amount: "58.00", day: 4, since: 0 },
  { vendor: "Stockhouse", name: "Stockhouse Photos", category: "Design", cycle: "monthly", amount: "29.00", day: 28 },
  { vendor: "Vaultline", name: "Vaultline Security", category: "Security", cycle: "annual", amount: "1188.00", day: 9, annualMonthsAgo: 1 },
];
const HISTORY = 9;

async function main() {
  const { values } = parseArgs({ options: { slug: { type: "string" } } });
  if (!values.slug) throw new Error("Usage: npm run demo -- --slug name");
  const [row] = await db.select({ org: organizations, userId: users.id, email: users.email }).from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId)).innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(organizations.slug, values.slug), eq(memberships.role, "owner"))).limit(1);
  if (!row) throw new Error("No organization with that slug and an accepted owner invitation.");
  if ((await db.select({ id: vendors.id }).from(vendors).where(eq(vendors.organizationId, row.org.id)).limit(1)).length) throw new Error("This organization already has data. Demo data only goes into an empty one.");

  const actor: Actor = { userId: row.userId, email: row.email, organizationId: row.org.id, role: "owner" };
  const currency = row.org.baseCurrency, today = todayInTz(row.org.timezone), month = monthStart(today);
  const on = (monthsAgo: number, day: number) => addDaysIso(addMonthsIso(month, -monthsAgo), day - 1);
  const categories = new Map<string, string>();
  let n = 0;
  for (const p of PLANS) {
    if (!categories.has(p.category)) categories.set(p.category, (await createReference(actor, "category", { name: p.category })).id);
    const vendorId = (await createVendor(actor, { name: p.vendor, defaultCurrency: currency, defaultCategoryId: categories.get(p.category) })).id;
    const first = p.annualMonthsAgo ?? p.since ?? HISTORY;
    // Scheduled from the next bill on, so past dates aren't reported as missing their invoice.
    const dates = p.cycle === "annual" ? [on(first, p.day)] : Array.from({ length: first - (p.until ?? 0) + 1 }, (_, i) => on(first - i, p.day)).filter((d) => d <= today);
    const next = p.cycle === "annual" ? addMonthsIso(dates[0]!, 12) : dates.length ? addMonthsIso(dates.at(-1)!, 1) : on(0, p.day);
    const { id } = await createSubscription(actor, { vendorId, name: p.name, categoryId: categories.get(p.category), status: "active", renewalMode: "auto", billingCycle: p.cycle, anchorDate: next, billingTimezone: row.org.timezone, noticePeriodDays: 7, amount: p.amount, currency });
    for (const date of dates) {
      const amount = p.was && date < month ? p.was : p.amount;
      await createInvoice(actor, { vendorId, subscriptionId: id, invoiceNumber: `DEMO-${String(++n).padStart(4, "0")}`, invoiceDate: date, dueDate: date, currency, lines: [{ description: p.name, quantity: "1", unitAmount: amount }], paid: { on: date, method: "card" } });
    }
    if (p.until) await changeLifecycle(actor, id, { type: "cancel", effectiveDate: today });
  }
  const asset = { termMonths: 12, notes: "", status: "active" as const, currency, accountUsername: "demo" };
  await createWebAsset(actor, { ...asset, kind: "domain", name: "demo-shop.example", provider: "Registrar One", autoRenew: true, renewalCost: "14.98", expiresOn: addDaysIso(today, 6) });
  await createWebAsset(actor, { ...asset, kind: "hosting", name: "Demo web hosting", provider: "Hostfield", autoRenew: false, renewalCost: "131.88", expiresOn: addDaysIso(today, 33) });
  await createBudget(actor, { name: "All software", scope: "organization", periodType: "monthly", periodStart: month, amount: "900" });
  console.log(`Added ${PLANS.length} subscriptions, ${n} paid invoices, 2 domains and hosting plans and a budget to ${row.org.name}.`);
}
main().then(() => process.exit(0), (e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
