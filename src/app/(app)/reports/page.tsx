import type { Metadata } from "next";
import { can, requirePageSession } from "@/lib/auth/guard";
import { formatDate, todayInTz } from "@/lib/dates";
import { toDecimal } from "@/lib/money";
import { RANGE_LABELS, RANGES, reportRange } from "@/lib/periods";
import { DIMENSIONS, getSpendReport } from "@/server/queries/reports";
import { basisOf, dimensionOf } from "@/server/reports/exports";
import { ColumnChart } from "@/components/charts/ColumnChart";
import { Button, EmptyState, Input, PageHeader, Panel } from "@/components/ui/primitives";
import { FilterTabs } from "@/components/ui/filters";
import { Money } from "@/components/ui/money";
import { Breakdown, BY_LABELS, Conversions, Entries, ExportLinks, Gaps, monthPoints, monthWithin, ReportNav, yearPoints } from "./parts";

export const metadata: Metadata = { title: "Spend report" };

export default async function SpendPage({ searchParams }: { searchParams: Promise<{ range?: string; from?: string; to?: string; basis?: string; by?: string }> }) {
  const s = await requirePageSession("report:read");
  const sp = await searchParams;
  const range = reportRange(sp, todayInTz(s.timezone)), basis = basisOf(sp.basis), by = dimensionOf(sp.by);
  const r = await getSpendReport(s, range, basis, by);
  const base = s.baseCurrency, custom = range.key === "custom";
  const when: Record<string, string> = custom ? { from: range.from, to: range.to } : { range: range.key };
  const billed = basis === "billed";
  const change = r.change === null ? null : Number(r.change);

  // Past two years, months are too thin to read or click.
  const yearly = r.months.length > 24;
  const open = (w: { from: string; to: string }) => `/reports?${new URLSearchParams({ ...w, basis, by: yearly ? "month" : "entry" })}`;
  const points = yearly
    ? yearPoints(r.months, (y) => open({ from: `${y}-01-01` < range.from ? range.from : `${y}-01-01`, to: `${y}-12-31` > range.to ? range.to : `${y}-12-31` }))
    : monthPoints(r.months, (m) => open(monthWithin(m, range.from, range.to)));

  return (
    <>
      <PageHeader title="Reports" description="Every report adds up the same verified payments, so the totals always agree."
        actions={can(s, "report:export") && <ExportLinks report="spend" params={{ ...when, basis, by }} />} />
      <ReportNav current="spend" />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <FilterTabs base="/reports" param="range" current={range.key} keep={{ basis, by }} items={[...RANGES.map((k) => ({ key: k, label: RANGE_LABELS[k] }))]} />
        <form action="/reports" className="flex flex-wrap items-center gap-2 text-[13px] text-muted">
          <input type="hidden" name="basis" value={basis} /><input type="hidden" name="by" value={by} />
          <label className="flex items-center gap-2">From <Input type="date" name="from" required defaultValue={range.from} className="w-36" /></label>
          <label className="flex items-center gap-2">to <Input type="date" name="to" required defaultValue={range.to} className="w-36" /></label>
          <Button type="submit" variant="secondary">Show</Button>
        </form>
      </div>

      <Panel>
        <Gaps gaps={r.gaps} base={base} canFix={can(s, "budget:write")} />
        <div className="px-5 pt-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-[13px] text-muted">{billed ? "Billed" : "Paid"}, {formatDate(range.from)} to {formatDate(range.to)}</p>
              <p className="mt-1 font-display text-[32px] leading-none font-extrabold tracking-[-0.03em]"><Money amount={r.total} currency={base} className="[font-variant-numeric:normal]" /></p>
              <p className="mt-2 text-[13px] text-muted">
                {change === null ? (toDecimal(r.previous).isZero() && !r.gaps.length ? "Nothing to compare with in the period before." : null)
                  : change === 0 ? "About the same as the period before."
                  : <>{Math.abs(change)}% {change > 0 ? "more" : "less"} than {formatDate(range.prevFrom)} to {formatDate(range.prevTo)} (<Money amount={r.previous} currency={base} />).</>}
                {toDecimal(r.back).gt(0) && <> {billed ? "Credit notes" : "Refunds"} of <Money amount={r.back} currency={base} /> are already taken off.</>}
              </p>
            </div>
            <FilterTabs base="/reports" param="basis" current={basis} keep={{ ...when, by }} items={[{ key: "paid", label: "Paid" }, { key: "billed", label: "Billed" }]} />
          </div>
          {r.entries.length > 0 && points.length > 1 && (
            <div className="mt-6 mb-5">
              <ColumnChart currency={base} tone={billed ? "billed" : "paid"} label={`${billed ? "Billed" : "Paid"} per ${yearly ? "year" : "month"}`} points={points} />
            </div>
          )}
        </div>
        {r.entries.length === 0 ? (
          <EmptyState title={billed ? "No approved invoices in this period" : "No payments in this period"}
            body={billed ? "Invoices count here once they're approved, by their invoice date." : "Payments count here once they're verified, by their payment date."} />
        ) : (
          <>
            <div className="mt-5 border-y border-line-soft px-5 py-3">
              <FilterTabs base="/reports" param="by" current={by} keep={{ ...when, basis }} items={DIMENSIONS.map((d) => ({ key: d, label: BY_LABELS[d] }))} />
            </div>
            {by === "entry" ? <Entries entries={r.entries} names={r.names} base={base} />
              : <Breakdown rows={r.rows} by={by} base={base} tone={billed ? "billed" : "paid"} total={r.total} totalLabel={billed ? "Total billed" : "Total paid"} />}
            <Conversions used={r.conversions} base={base} />
          </>
        )}
      </Panel>
    </>
  );
}
