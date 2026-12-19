import { and, asc, eq, gte, lt, lte } from "drizzle-orm";
import { db, type DbOrTx } from "@/db";
import { renewalOccurrences, subscriptions, subscriptionTerms, vendors, webAssets } from "@/db/schema";
import { addDaysIso, monthStart } from "@/lib/dates";
import { compareMonths, type CompareEntry, type Service, type ServiceInfo } from "@/lib/month-comparison";
import { addMonthsIso } from "@/lib/periods";
import { sumMoney } from "@/lib/money";
import { loadRates } from "@/server/finance/fx";
import { forecastEntries, type Org, owedEntries, paidEntries, type SpendEntry, stillExpected, totalOf, unconverted } from "@/server/finance/spend";

/** "2026-11" from a URL as the first of that month. Anything invalid or in the future means the current month. */
export function monthParam(v: string | undefined, today: string): string {
  const now = monthStart(today);
  return v && /^20\d\d-(0[1-9]|1[0-2])$/.test(v) && `${v}-01` <= now ? `${v}-01` : now;
}

const keyOf = (e: SpendEntry) => (e.asset ? `asset:${e.sourceId}` : e.subscriptionId ? `sub:${e.subscriptionId}` : `vendor:${e.vendorId}`);
const brief = (e: SpendEntry): CompareEntry => ({ amount: e.amount, base: e.base, currency: e.currency, kind: e.kind, bill: e.invoiceNumber ?? `${e.sourceId}${e.date}` });

/**
 * One calendar month against the one before, service by service. For the running month, what's still owed
 * or expected before it ends is added to what's paid, so it can be compared with a whole month.
 */
export async function getMonthComparison(org: Org, month: string, today: string, conn: DbOrTx = db) {
  const id = org.organizationId, previous = addMonthsIso(month, -1), end = addDaysIso(addMonthsIso(month, 1), -1);
  const running = month === monthStart(today), until = running ? today : end;
  // One after another: inside a transaction these share a single connection.
  const rates = await loadRates(id, org.baseCurrency, conn);
  const paid = await paidEntries(org, previous, until, { rates, conn });
  const history = await paidEntries(org, addMonthsIso(previous, -12), addDaysIso(previous, -1), { rates, conn });
  const expected = running ? [...await owedEntries(org, end, today, { rates, conn }), ...await forecastEntries(org, today, end, today, { rates, conn })] : [];
  const subs = await conn.select({ id: subscriptions.id, name: subscriptions.name, vendor: vendors.name, status: subscriptions.status }).from(subscriptions)
    .innerJoin(vendors, eq(vendors.id, subscriptions.vendorId)).where(eq(subscriptions.organizationId, id));
  const terms = await conn.select({ sub: subscriptionTerms.subscriptionId, unit: subscriptionTerms.intervalUnit, count: subscriptionTerms.intervalCount, anchor: subscriptionTerms.anchorDate }).from(subscriptionTerms)
    .where(eq(subscriptionTerms.organizationId, id)).orderBy(asc(subscriptionTerms.effectiveFrom), asc(subscriptionTerms.createdAt));
  const missed = await conn.select({ sub: renewalOccurrences.subscriptionId, date: renewalOccurrences.scheduledDate }).from(renewalOccurrences)
    .where(and(eq(renewalOccurrences.organizationId, id), stillExpected, gte(renewalOccurrences.scheduledDate, month), lte(renewalOccurrences.scheduledDate, end), lt(renewalOccurrences.scheduledDate, today)))
    .orderBy(renewalOccurrences.scheduledDate);
  const vendorNames = new Map((await conn.select({ id: vendors.id, name: vendors.name }).from(vendors).where(eq(vendors.organizationId, id))).map((v) => [v.id, v.name]));
  const assetTerms = new Map((await conn.select({ id: webAssets.id, months: webAssets.termMonths }).from(webAssets).where(eq(webAssets.organizationId, id))).map((a) => [a.id, a.months]));

  const term = new Map(terms.map((t) => [t.sub, t])), first = new Map([...terms].reverse().map((t) => [t.sub, t.anchor]));
  const sub = new Map(subs.map((s) => [s.id, s])), missedOn = new Map(missed.map((x) => [x.sub, x.date]));
  const seen = new Set(history.map(keyOf));
  const before = paid.filter((e) => e.date < month), now = paid.filter((e) => e.date >= month);

  const groups = new Map<string, Service>();
  const add = (e: SpendEntry, to: "before" | "paid" | "expected") => {
    const key = keyOf(e);
    let g = groups.get(key);
    if (!g) {
      const s = e.subscriptionId ? sub.get(e.subscriptionId) : undefined, t = s && term.get(s.id);
      const info: ServiceInfo = e.asset ? { everyMonths: assetTerms.get(e.sourceId) ?? null, state: "active", startedOn: null, missedOn: null, asset: true } : {
        everyMonths: t ? (t.unit === "year" ? 12 : t.unit === "month" ? 1 : 0) * t.count : null, asset: false,
        state: !s ? null : s.status === "paused" ? "paused" : ["cancelled", "expired", "archived"].includes(s.status) ? "ended" : "active",
        startedOn: s ? first.get(s.id) ?? null : null, missedOn: s ? missedOn.get(s.id) ?? null : null,
      };
      const vendor = vendorNames.get(e.vendorId ?? "") ?? null;
      g = {
        key, info, before: [], paid: [], expected: [], seen: seen.has(key), label: e.asset?.name ?? s?.name ?? vendor ?? "Unknown", vendor: e.asset?.provider ?? (s ? vendor : null),
        href: e.asset ? `/domains?q=${encodeURIComponent(e.asset.name)}` : s ? `/subscriptions/${s.id}` : e.vendorId ? `/vendors/${e.vendorId}` : null,
      };
      groups.set(key, g);
    }
    g[to].push(brief(e));
  };
  before.forEach((e) => add(e, "before")); now.forEach((e) => add(e, "paid")); expected.forEach((e) => add(e, "expected"));

  // Running totals per day of the month, for the pace chart.
  const daysIn = (m: string) => Number(addDaysIso(addMonthsIso(m, 1), -1).slice(8));
  const pace = (es: SpendEntry[], m: string, days: number, from = 1, start = "0") => Array.from({ length: Math.max(0, days - from + 1) }, (_, i) => {
    const day = `${m.slice(0, 8)}${String(from + i).padStart(2, "0")}`;
    return { day: from + i, total: sumMoney([start, totalOf(es.filter((e) => e.date <= day))]).toString() };
  });
  const untilDay = Number(until.slice(8)), paidTotal = totalOf(now).toString();
  const sameDay = addDaysIso(previous, Math.min(untilDay, daysIn(previous)) - 1);

  return {
    month, previous, end, running, until, sameDay,
    ...compareMonths([...groups.values()], { month, previous, running, currency: org.baseCurrency }),
    /** The same number of days into the month before. */
    beforeSameDays: totalOf(before.filter((e) => e.date <= sameDay)).toString(),
    pace: { before: pace(before, previous, daysIn(previous)), paid: pace(now, month, untilDay), expected: running && expected.length ? pace(expected, month, daysIn(month), untilDay, paidTotal) : [] },
    gaps: unconverted([...before, ...now, ...expected]),
  };
}
export type MonthComparison = Awaited<ReturnType<typeof getMonthComparison>>;
