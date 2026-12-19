import "server-only";
import { db } from "@/db";
import { writeAudit } from "@/lib/audit";
import { todayInTz } from "@/lib/dates";
import { type Column, type Sheet } from "@/lib/export";
import { minorUnits, toDecimal } from "@/lib/money";
import { periodLabel, reportRange } from "@/lib/periods";
import { hasPermission } from "@/lib/rbac";
import { rateLimit } from "@/lib/security/rate-limit";
import type { SessionContext } from "@/lib/auth/service";
import { ASSET_KIND_LABELS, assetState, tenureLabel } from "@/lib/web-assets";
import { type Actor, assertCan, auditActor, DomainError } from "@/server/domain/common";
import type { SpendEntry, SpendKind } from "@/server/finance/spend";
import { listBudgets } from "@/server/queries/budgets";
import { getMonthComparison, monthParam } from "@/server/queries/month";
import { type Basis, type conversions, DIMENSIONS, type Dimension, FORECAST_MONTHS, getForecastReport, getSpendReport, loadNames, type Names, type ReportRow } from "@/server/queries/reports";
import { ASSET_VIEWS, type AssetView, listWebAssets } from "@/server/queries/web-assets";

export const REPORTS = ["spend", "month", "forecast", "budgets", "domains"] as const;
export type ReportName = (typeof REPORTS)[number];
export type Params = Record<string, string | undefined>;
type Built = { sheets: Sheet[]; filename: string };

export const dimensionOf = (v: string | undefined): Dimension => ((DIMENSIONS as readonly string[]).includes(v ?? "") ? (v as Dimension) : "vendor");
export const basisOf = (v: string | undefined): Basis => (v === "billed" ? "billed" : "paid");
export const forecastMonthsOf = (v: string | undefined): number => FORECAST_MONTHS.find((m) => String(m) === v) ?? 12;

const HEADINGS: Record<Exclude<Dimension, "entry">, string> = { vendor: "Vendor", category: "Category", subscription: "Subscription", department: "Department", month: "Month" };
export const KIND_LABELS: Record<SpendKind, string> = { payment: "Payment", refund: "Refund", invoice: "Invoice", credit: "Credit note", renewal: "Subscription renewal", asset: "Domain or hosting renewal", balance: "Unpaid invoice" };

const plain = (amount: string, currency: string) => toDecimal(amount).toFixed(minorUnits(currency));
const gapText = (gaps: { currency: string; amount: string }[]) => gaps.map((g) => `${g.currency} ${plain(g.amount, g.currency)}`).join("; ");

function groupSheet(name: string, rows: ReportRow[], by: Exclude<Dimension, "entry">, base: string): Sheet {
  return {
    name,
    columns: [{ header: HEADINGS[by] }, { header: `Amount (${base})`, type: "amount" }, { header: "Share", type: "percent" }, { header: "Entries", type: "number" }, { header: "Not converted" }],
    rows: rows.map((r) => [r.label, plain(r.amount, base), r.share, r.count, gapText(r.gaps)]),
  };
}

const ENTRY_COLUMNS = (base: string): Column[] => [
  { header: "Date", type: "date" }, { header: "Type" }, { header: "Vendor" }, { header: "Invoice number" }, { header: "Subscription" }, { header: "Category" }, { header: "Department" },
  { header: "Currency" }, { header: "Amount", type: "amount" }, { header: `Amount (${base})`, type: "amount" }, { header: "Exchange rate", type: "number" }, { header: "Rate from", type: "date" },
];
function entrySheet(name: string, entries: SpendEntry[], names: Names, base: string): Sheet {
  return {
    name, columns: ENTRY_COLUMNS(base),
    rows: entries.map((e) => [
      e.date, KIND_LABELS[e.kind], e.asset?.provider ?? names.vendor.get(e.vendorId ?? ""), e.invoiceNumber, e.asset?.name ?? names.subscription.get(e.subscriptionId ?? ""),
      e.asset ? "Domains and hosting" : names.category.get(e.categoryId ?? ""), names.department.get(e.departmentId ?? ""),
      e.currency, plain(e.amount.toString(), e.currency), e.base ? plain(e.base.toString(), base) : null, e.rate ? toDecimal(e.rate.rate).toString() : null, e.rate?.date,
    ]),
  };
}

function aboutSheet(lines: [string, string][], used: ReturnType<typeof conversions>, gaps: { currency: string; amount: string; count: number }[], base: string): Sheet {
  return {
    name: "About", columns: [{ header: "Item" }, { header: "Value" }],
    rows: [
      ...lines,
      ...used.map((c) => [`Converted from ${c.currency}`, `${plain(c.original, c.currency)} at ${c.rate} (rate from ${c.date}) = ${base} ${plain(c.converted, base)}`]),
      ...gaps.map((g) => [`Not converted: ${g.currency}`, `${plain(g.amount, g.currency)} in ${g.count} ${g.count === 1 ? "entry" : "entries"}, no exchange rate recorded`]),
    ],
  };
}

async function build(s: SessionContext, report: ReportName, p: Params): Promise<Built> {
  const today = todayInTz(s.timezone), base = s.baseCurrency;
  const made: [string, string] = ["Created", `${today} for ${s.organizationName}`];
  switch (report) {
    case "spend": {
      const range = reportRange(p, today), basis = basisOf(p.basis), by = dimensionOf(p.by);
      const r = await getSpendReport(s, range, basis, by);
      const what = basis === "billed" ? "Billed" : "Paid";
      const entries = entrySheet(basis === "billed" ? "Invoices" : "Payments", r.entries, r.names, base);
      const about = aboutSheet([["Report", basis === "billed" ? "Billed: approved invoices by invoice date, minus approved credit notes" : "Paid: verified payments by payment date, minus confirmed refunds"],
        ["Period", `${range.from} to ${range.to}`], [`Total (${base})`, plain(r.total, base)], made], r.conversions, r.gaps, base);
      return { filename: `veltrix-${what.toLowerCase()}-by-${by === "entry" ? "entry" : by}-${range.from}-to-${range.to}`, sheets: by === "entry" ? [entries, about] : [groupSheet(`${what} by ${by}`, r.rows, by, base), entries, about] };
    }
    case "month": {
      const month = monthParam(p.month, today), c = await getMonthComparison(s, month, today);
      const amount = (header: string): Column => ({ header: `${header} (${base})`, type: "amount" });
      const KIND = { up: "Went up", down: "Went down", timing: "Only a different date", same: "Same" };
      const about = aboutSheet([["Report", "One month against the month before, per service. For a month that isn't over, what's still owed or expected is included."], ["Month", month.slice(0, 7)], ["Compared with", c.previous.slice(0, 7)],
        [`Month before (${base})`, plain(c.before, base)], [`Went up (${base})`, plain(c.up, base)], [`Went down (${base})`, plain(c.down, base)], [`Different date (${base})`, plain(c.timing, base)], [`This month (${base})`, plain(c.now, base)], made], [], c.gaps, base);
      return {
        filename: `veltrix-month-${month.slice(0, 7)}`,
        sheets: [{
          name: "Changes",
          columns: [{ header: "Service" }, { header: "Vendor" }, { header: "Change" }, { header: "Reason" }, amount("Month before"), amount("Paid"), amount("Still to come"), amount("Difference"), amount("Over a year")],
          rows: (["up", "down", "timing", "same"] as const).flatMap((k) => c.changes[k].map((x) => [x.label, x.vendor, KIND[k], x.reason, plain(x.before, base), plain(x.paid, base), plain(x.expected, base), plain(x.delta, base), x.perYear && plain(x.perYear, base)])),
        }, about],
      };
    }
    case "forecast": {
      const by = dimensionOf(p.by), r = await getForecastReport(s, forecastMonthsOf(p.months), by, today);
      const entries = entrySheet("Expected renewals", r.entries, r.names, base);
      const about = aboutSheet([["Report", "Forecast: renewals expected from today. These are not invoices and nothing has been paid."], ["Period", `${today} to ${r.to}`], [`Total (${base})`, plain(r.total, base)], made], r.conversions, r.gaps, base);
      return { filename: `veltrix-forecast-by-${by}-${today}-to-${r.to}`, sheets: by === "entry" ? [entries, about] : [groupSheet(`Forecast by ${by}`, r.rows, by, base), entries, about] };
    }
    case "budgets": {
      const [list, names] = await Promise.all([listBudgets(s, today), loadNames(s.organizationId)]);
      const amount = (header: string): Column => ({ header: `${header} (${base})`, type: "amount" });
      return {
        filename: `veltrix-budgets-${today}`,
        sheets: [{
          name: "Budgets",
          columns: [{ header: "Budget" }, { header: "Covers" }, { header: "Period" }, { header: "From", type: "date" }, { header: "To", type: "date" }, amount("Limit"), amount("Spent"), amount("Owed"), amount("Expected"), amount("Left after that"), { header: "Status" }, { header: "Not converted" }],
          rows: list.map((b) => [
            b.budget.name, b.budget.scope === "organization" ? "Whole organization" : names[b.budget.scope].get(b.budget.scopeRefId ?? ""), periodLabel(b.period), b.period.start, b.period.end,
            plain(b.limit, base), plain(b.spent, base), plain(b.owed, base), plain(b.expected, base), plain(b.left, base),
            b.health === "over" ? "Over the limit" : b.health === "at_risk" ? "Likely to go over" : "Within the limit", gapText(b.gaps),
          ]),
        }],
      };
    }
    case "domains": {
      const view = (ASSET_VIEWS as readonly string[]).includes(p.view ?? "") ? (p.view as AssetView) : "all";
      const { rows } = await listWebAssets(s.organizationId, today, { view, q: p.q });
      const STATE = { active: "Active", not_renewing: "Not renewing", cancelled: "Cancelled", expired: "Expired", check: "Check renewal" };
      return {
        filename: `veltrix-domains-hosting-${today}`,
        sheets: [{
          name: "Domains and hosting",
          columns: [{ header: "Name" }, { header: "Type" }, { header: "Status" }, { header: "Auto-renew" }, { header: "Provider" }, { header: "Username" }, { header: "Currency" }, { header: "Renewal cost", type: "amount" }, { header: "Tenure" }, { header: "Expiration or renewal", type: "date" }, { header: "Comments" }],
          rows: rows.map((a) => [a.name, ASSET_KIND_LABELS[a.kind], STATE[assetState(a, today)], a.autoRenew ? "Enabled" : "Disabled", a.provider, a.accountUsername, a.currencyCode, plain(a.renewalCost, a.currencyCode), tenureLabel(a.termMonths), a.expiresOn, a.notes]),
        }],
      };
    }
  }
}

/** What someone must be able to see on screen before they can take it away as a file. */
const VIEW = { spend: "report:read", month: "report:read", forecast: "report:read", budgets: "budget:read", domains: "subscription:read" } as const;
const EXPORTS_PER_HOUR = 60;

export const canExport = (s: Pick<SessionContext, "role">, report: ReportName) => hasPermission(s.role, "report:export") && hasPermission(s.role, VIEW[report]);

/** Builds the file and records who exported what. */
export async function exportReport(s: SessionContext, actor: Actor, report: ReportName, params: Params, format: string): Promise<Built> {
  assertCan(actor, "report:export");
  assertCan(actor, VIEW[report]);
  if (!(await rateLimit(`export:${actor.userId}`, EXPORTS_PER_HOUR, 3600))) throw new DomainError("conflict", `You can export ${EXPORTS_PER_HOUR} files an hour. Try again later.`);
  const built = await build(s, report, params);
  await writeAudit(db, auditActor(actor), { action: "report.export", resourceType: "report", resourceId: report, after: { format, file: built.filename, rows: built.sheets[0]!.rows.length } });
  return built;
}
