import "server-only";
import { and, count, desc, eq, lt, sql } from "drizzle-orm";
import { db } from "@/db";
import { categories, departments, fxRates, renewalOccurrences, subscriptions, users, vendors } from "@/db/schema";
import { addDaysIso, formatDate, monthStart } from "@/lib/dates";
import { type Decimal, sumMoney, toDecimal } from "@/lib/money";
import { addMonthsIso, monthsIn, type ReportRange } from "@/lib/periods";
import { billedEntries, forecastEntries, type Org, paidEntries, type SpendEntry, stillExpected, totalOf, unconverted } from "@/server/finance/spend";

export const DIMENSIONS = ["vendor", "category", "subscription", "department", "month", "entry"] as const;
export type Dimension = (typeof DIMENSIONS)[number];
export type Basis = "paid" | "billed";
export type Names = Record<"vendor" | "category" | "subscription" | "department", Map<string, string>>;

/** Names for every id an entry can carry, including archived ones: reports cover the past. */
export async function loadNames(org: string): Promise<Names> {
  const [v, c, s, d] = await Promise.all([
    db.select({ id: vendors.id, name: vendors.name }).from(vendors).where(eq(vendors.organizationId, org)),
    db.select({ id: categories.id, name: categories.name }).from(categories).where(eq(categories.organizationId, org)),
    db.select({ id: subscriptions.id, name: subscriptions.name }).from(subscriptions).where(eq(subscriptions.organizationId, org)),
    db.select({ id: departments.id, name: departments.name }).from(departments).where(eq(departments.organizationId, org)),
  ]);
  const map = (rows: { id: string; name: string }[]) => new Map(rows.map((r) => [r.id, r.name]));
  return { vendor: map(v), category: map(c), subscription: map(s), department: map(d) };
}

const NONE = { vendor: "No vendor", category: "No category", subscription: "Not linked to a subscription", department: "No department" };
const monthLabel = (m: string) => formatDate(m, { month: "long", year: "numeric" });

/** What an entry counts under. `id` is null for the "none" group and for domains and hosting. */
export function groupOf(e: SpendEntry, by: Exclude<Dimension, "entry">, names: Names): { key: string; id: string | null; label: string } {
  if (by === "month") return { key: monthStart(e.date), id: null, label: monthLabel(monthStart(e.date)) };
  if (e.asset) {
    if (by === "vendor") return { key: `provider:${e.asset.provider}`, id: null, label: e.asset.provider };
    if (by === "subscription") return { key: `asset:${e.sourceId}`, id: null, label: e.asset.name };
    if (by === "category") return { key: "assets", id: null, label: "Domains and hosting" };
  }
  const id = { vendor: e.vendorId, category: e.categoryId, subscription: e.subscriptionId, department: e.departmentId }[by];
  return id ? { key: id, id, label: names[by].get(id) ?? "Unknown" } : { key: "none", id: null, label: NONE[by] };
}

export type ReportRow = { key: string; id: string | null; label: string; amount: string; count: number; share: string; gaps: { currency: string; amount: string }[] };

/** Converted totals per group, largest first (months in order). Shares are of the groups with a positive total. */
export function breakdown(entries: SpendEntry[], by: Exclude<Dimension, "entry">, names: Names, months: string[] = []): ReportRow[] {
  const groups = new Map<string, { id: string | null; label: string; entries: SpendEntry[] }>();
  if (by === "month") for (const m of months) groups.set(m, { id: null, label: monthLabel(m), entries: [] });
  for (const e of entries) {
    const g = groupOf(e, by, names);
    const row = groups.get(g.key) ?? { id: g.id, label: g.label, entries: [] };
    row.entries.push(e);
    groups.set(g.key, row);
  }
  const rows = [...groups].map(([key, g]) => ({ key, id: g.id, label: g.label, total: totalOf(g.entries), count: g.entries.length, gaps: unconverted(g.entries) }));
  const positive = sumMoney(rows.filter((r) => r.total.gt(0)).map((r) => r.total));
  if (by !== "month") rows.sort((a, b) => b.total.comparedTo(a.total) || a.label.localeCompare(b.label));
  return rows.map((r) => ({
    key: r.key, id: r.id, label: r.label, count: r.count, amount: r.total.toString(), gaps: r.gaps.map(({ currency, amount }) => ({ currency, amount })),
    share: r.total.gt(0) ? r.total.div(positive).mul(100).toFixed(1) : "0.0",
  }));
}

/** One line per currency and rate that was used, so every converted figure can be checked. */
export function conversions(entries: SpendEntry[]) {
  return [...Map.groupBy(entries.filter((e) => e.rate && e.base), (e) => `${e.currency}|${e.rate!.date}`).values()].map((es) => ({
    currency: es[0]!.currency, rate: toDecimal(es[0]!.rate!.rate).toString(), date: es[0]!.rate!.date,
    original: sumMoney(es.map((e) => e.amount)).toString(), converted: totalOf(es).toString(),
  })).sort((a, b) => a.currency.localeCompare(b.currency) || a.date.localeCompare(b.date));
}

const percentChange = (now: Decimal, before: Decimal) => now.minus(before).div(before).mul(100).toFixed(0);

export async function getSpendReport(org: Org, range: ReportRange, basis: Basis, by: Dimension) {
  const load = basis === "billed" ? billedEntries : paidEntries;
  const [entries, previous, names] = await Promise.all([load(org, range.from, range.to), load(org, range.prevFrom, range.prevTo), loadNames(org.organizationId)]);
  const months = monthsIn(range.from, range.to);
  const total = totalOf(entries), before = totalOf(previous);
  const gaps = unconverted(entries);
  return {
    entries, names, months: breakdown(entries, "month", names, months), rows: by === "entry" ? [] : breakdown(entries, by, names, months),
    total: total.toString(),
    /** Refunds (paid) or credit notes (billed), already subtracted from the total. */
    back: totalOf(entries.filter((e) => e.kind === "refund" || e.kind === "credit")).abs().toString(),
    /** Percent against the same stretch before. Null when there's nothing to compare with, or part of it isn't converted. */
    change: before.gt(0) && !gaps.length && !unconverted(previous).length ? percentChange(total, before) : null,
    previous: before.toString(), conversions: conversions(entries), gaps,
  };
}

export const FORECAST_MONTHS = [3, 6, 12] as const;

/** What's expected to bill from today: scheduled renewals only, no guessing from trends. */
export async function getForecastReport(org: Org, months: number, by: Dimension, today: string) {
  const to = addDaysIso(addMonthsIso(today, months), -1);
  const [entries, names, missed] = await Promise.all([
    forecastEntries(org, today, to, today), loadNames(org.organizationId),
    db.select({ n: count() }).from(renewalOccurrences).where(and(eq(renewalOccurrences.organizationId, org.organizationId), stillExpected, lt(renewalOccurrences.scheduledDate, today))),
  ]);
  const list = monthsIn(today, to);
  return {
    entries, names, to, months: breakdown(entries, "month", names, list), rows: by === "entry" ? [] : breakdown(entries, by, names, list),
    total: totalOf(entries).toString(), conversions: conversions(entries), gaps: unconverted(entries),
    /** Billing dates that passed without an invoice. Not in the forecast, and not in spend either. */
    withoutInvoice: missed[0]?.n ?? 0,
  };
}

// ── Exchange rates ───────────────────────────────────────────────────────────
export async function listRates(org: string) {
  return db.select({ id: fxRates.id, currency: fxRates.baseCurrency, rate: fxRates.rate, date: fxRates.effectiveDate, by: users.name }).from(fxRates)
    .leftJoin(users, eq(users.id, fxRates.createdBy)).where(eq(fxRates.organizationId, org)).orderBy(fxRates.baseCurrency, desc(fxRates.effectiveDate)).limit(2000);
}

export type MissingRate = { currency: string; since: string; firstRate: string | null };

/** Currencies in use whose first amount is older than their first recorded rate. */
export async function missingRates(org: Org, today: string): Promise<MissingRate[]> {
  const id = org.organizationId;
  const result = await db.execute<{ currency: string; since: string; first_rate: string | null }>(sql`
    SELECT x.currency, MIN(x.day)::text AS since,
      (SELECT MIN(f.effective_date)::text FROM fx_rates f WHERE f.organization_id = ${id} AND f.base_currency = x.currency AND f.quote_currency = ${org.baseCurrency}) AS first_rate
    FROM (
      SELECT currency_code AS currency, payment_date AS day FROM payments WHERE organization_id = ${id} AND status = 'verified'
      UNION ALL SELECT currency_code, invoice_date FROM invoices WHERE organization_id = ${id} AND approved_at IS NOT NULL AND status NOT IN ('draft', 'void')
      UNION ALL SELECT currency_code, ${today}::date FROM renewal_occurrences WHERE organization_id = ${id} AND status IN ('scheduled', 'awaiting_approval', 'renewed') AND linked_invoice_id IS NULL AND scheduled_date >= ${today}::date
      UNION ALL SELECT currency_code, ${today}::date FROM web_assets WHERE organization_id = ${id} AND status = 'active'
    ) x WHERE x.currency <> ${org.baseCurrency} GROUP BY x.currency ORDER BY x.currency`);
  const rows = Array.isArray(result) ? result : (result as unknown as { rows: { currency: string; since: string; first_rate: string | null }[] }).rows;
  return rows.filter((r) => !r.first_rate || r.first_rate > r.since).map((r) => ({ currency: r.currency, since: r.since, firstRate: r.first_rate }));
}
