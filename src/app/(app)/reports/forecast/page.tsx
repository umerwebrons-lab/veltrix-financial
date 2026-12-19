import type { Metadata } from "next";
import Link from "next/link";
import { can, requirePageSession } from "@/lib/auth/guard";
import { formatDate, todayInTz } from "@/lib/dates";
import { DIMENSIONS, FORECAST_MONTHS, getForecastReport } from "@/server/queries/reports";
import { dimensionOf, forecastMonthsOf } from "@/server/reports/exports";
import { ColumnChart } from "@/components/charts/ColumnChart";
import { EmptyState, PageHeader, Panel } from "@/components/ui/primitives";
import { FilterTabs } from "@/components/ui/filters";
import { Money } from "@/components/ui/money";
import { Breakdown, BY_LABELS, Conversions, Entries, ExportLinks, Gaps, monthPoints, ReportNav } from "../parts";

export const metadata: Metadata = { title: "Forecast" };

export default async function ForecastPage({ searchParams }: { searchParams: Promise<{ months?: string; by?: string }> }) {
  const s = await requirePageSession("report:read");
  const sp = await searchParams;
  const months = forecastMonthsOf(sp.months), by = dimensionOf(sp.by ?? "subscription"), today = todayInTz(s.timezone);
  const r = await getForecastReport(s, months, by, today);
  const base = s.baseCurrency, keep = { months: String(months) };

  return (
    <>
      <PageHeader title="Reports" description="What's expected to bill next, from your subscriptions, domains and hosting. Nothing here has been invoiced or paid."
        actions={can(s, "report:export") && <ExportLinks report="forecast" params={{ ...keep, by }} />} />
      <ReportNav current="forecast" />
      <div className="mb-4"><FilterTabs base="/reports/forecast" param="months" current={String(months)} keep={{ by }} items={FORECAST_MONTHS.map((m) => ({ key: String(m), label: `Next ${m} months` }))} /></div>
      <Panel>
        <Gaps gaps={r.gaps} base={base} canFix={can(s, "budget:write")} />
        <div className="px-5 pt-5">
          <p className="text-[13px] text-muted">Expected, {formatDate(today)} to {formatDate(r.to)}</p>
          <p className="mt-1 font-display text-[32px] leading-none font-extrabold tracking-[-0.03em]"><Money amount={r.total} currency={base} className="[font-variant-numeric:normal]" /></p>
          {r.withoutInvoice > 0 && (
            <p className="mt-2 text-[13px] text-warning-ink">
              {r.withoutInvoice === 1 ? "1 billing date has" : `${r.withoutInvoice} billing dates have`} passed without an invoice and {r.withoutInvoice === 1 ? "isn't" : "aren't"} counted here. <Link href="/renewals?view=past" className="font-medium underline">See past renewals</Link>
            </p>
          )}
          {r.entries.length > 0 && <div className="mt-6 mb-5"><ColumnChart currency={base} tone="forecast" label="Expected per month" points={monthPoints(r.months, () => undefined)} /></div>}
        </div>
        {r.entries.length === 0 ? (
          <EmptyState title="Nothing expected in this period" body="Forecasts come from active subscriptions, domains and hosting plans with a next billing date." />
        ) : (
          <>
            <div className="mt-5 border-y border-line-soft px-5 py-3">
              <FilterTabs base="/reports/forecast" param="by" current={by} keep={keep} items={DIMENSIONS.map((d) => ({ key: d, label: BY_LABELS[d] }))} />
            </div>
            {by === "entry" ? <Entries entries={r.entries} names={r.names} base={base} newestFirst={false} />
              : <Breakdown rows={r.rows} by={by} base={base} tone="forecast" total={r.total} totalLabel="Total expected" />}
            <Conversions used={r.conversions} base={base} />
          </>
        )}
      </Panel>
    </>
  );
}
