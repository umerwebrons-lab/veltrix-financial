import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { can, requirePageSession } from "@/lib/auth/guard";
import { formatDate, monthStart, todayInTz } from "@/lib/dates";
import { formatMoney, toDecimal } from "@/lib/money";
import { addMonthsIso } from "@/lib/periods";
import { getMonthComparison, monthParam } from "@/server/queries/month";
import { ChangeHeading, ChangeList, largest, signed } from "@/components/dashboard/MonthChanges";
import { MonthPace } from "@/components/dashboard/MonthPace";
import { CountUp } from "@/components/ui/CountUp";
import { EmptyState, PageHeader, Panel, PanelHeader } from "@/components/ui/primitives";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { ExportLinks, Gaps, ReportNav } from "../parts";

export const metadata: Metadata = { title: "Month by month" };

export default async function MonthPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const s = await requirePageSession("report:read");
  const today = todayInTz(s.timezone), month = monthParam((await searchParams).month, today), base = s.baseCurrency;
  const c = await getMonthComparison(s, month, today);
  const name = formatDate(month, { month: "long" }), prev = formatDate(c.previous, { month: "long" }), key = month.slice(0, 7);
  const money = (v: string) => formatMoney(v, base), delta = toDecimal(c.now).minus(toDecimal(c.before)), pace = toDecimal(c.paid).minus(toDecimal(c.beforeSameDays));
  const max = largest(c.changes.up, c.changes.down, c.changes.timing), none = !Object.values(c.changes).some((x) => x.length);
  const step = "grid size-9 place-items-center rounded-[var(--radius-control)] border border-line bg-surface text-ink-2 hover:bg-wash";
  const href = (m: string) => `/reports/month?month=${m.slice(0, 7)}`;
  const bridge = [[prev, c.before, false], ["Went up", c.up, true], ["Cut", c.down, true], ["Timing", c.timing, true], [c.running ? `${name}, expected` : name, c.now, false]] as const;

  return (
    <>
      <PageHeader title="Reports" description="What you spent in a month, and what changed since the month before."
        actions={can(s, "report:export") && <ExportLinks report="month" params={{ month: key }} />} />
      <ReportNav current="month" />
      <nav aria-label="Month" className="mb-4 flex items-center gap-2">
        <Link href={href(c.previous)} className={step} aria-label="Previous month"><ChevronLeft size={17} /></Link>
        <p className="min-w-40 text-center font-display text-[16px] font-bold">{formatDate(month, { month: "long", year: "numeric" })}</p>
        {month < monthStart(today) && <Link href={href(addMonthsIso(month, 1))} className={step} aria-label="Next month"><ChevronRight size={17} /></Link>}
      </nav>

      {none ? <Panel><Gaps gaps={c.gaps} base={base} canFix={can(s, "budget:write")} /><EmptyState title={`Nothing was paid in ${name} or ${prev}`} body="Payments count here once they're verified, by their payment date." /></Panel> : (
        <>
          <Panel>
            <Gaps gaps={c.gaps} base={base} canFix={can(s, "budget:write")} />
            <div className="grid gap-8 p-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
              <div>
                <p className="text-[13px] text-muted">Spent in {name}{c.running && " so far"}</p>
                <p className="mt-1 font-display text-[32px] leading-none font-extrabold tracking-[-0.03em]"><CountUp text={money(c.paid)} /></p>
                {c.running && <p className="mt-2 text-[13.5px] text-ink-2">{pace.isZero() ? `The same as by ${formatDate(c.sameDay, { day: "numeric", month: "long" })}.` : <><span className="num font-semibold">{money(pace.abs().toString())}</span> {pace.gt(0) ? "more" : "less"} than by {formatDate(c.sameDay, { day: "numeric", month: "long" })}.</>}</p>}
                <dl className="mt-5 flex flex-col text-[13.5px]">
                  {c.running && <div className="flex justify-between gap-4 border-t border-line-soft py-2"><dt className="text-muted">Still to come this month</dt><dd className="num font-medium">{money(c.expected)}</dd></div>}
                  {c.running && <div className="flex justify-between gap-4 border-t border-line-soft py-2"><dt className="text-muted">Expected for all of {name}</dt><dd className="num font-medium">{money(c.now)}</dd></div>}
                  <div className="flex justify-between gap-4 border-t border-line-soft py-2"><dt className="text-muted">Spent in {prev}</dt><dd className="num font-medium">{money(c.before)}</dd></div>
                  <div className="flex justify-between gap-4 border-t border-line py-2 font-semibold"><dt>Difference</dt><dd className="num">{signed(delta.toString(), base)}</dd></div>
                </dl>
              </div>
              <MonthPace before={c.pace.before} paid={c.pace.paid} expected={c.pace.expected} names={{ before: prev, now: name }} currency={base} />
            </div>
          </Panel>

          <dl className="my-6 grid grid-cols-2 gap-px overflow-hidden rounded-[var(--radius-panel)] border border-line bg-line shadow-[var(--shadow-panel)] sm:grid-cols-5" aria-label={`From ${prev} to ${name}`}>
            {bridge.map(([label, v, change]) => (
              <div key={label} className="bg-surface px-4 py-3.5 last:max-sm:col-span-2">
                <dt className="text-[12.5px] text-muted">{label}</dt>
                <dd className="num mt-0.5 text-[15px] font-semibold">{change ? signed(v, base) : money(v)}</dd>
              </div>
            ))}
          </dl>

          <div className="grid items-start gap-6 xl:grid-cols-2">
            {([["up", c.changes.up, c.up, "No service costs more than last month."], ["down", c.changes.down, c.down, "No service costs less than last month."]] as const).map(([dir, rows, total, empty]) => (
              <Panel key={dir}>
                <div className="border-b border-line-soft px-5 py-3.5"><ChangeHeading up={dir === "up"} amount={total} currency={base} /></div>
                {rows.length ? <ChangeList rows={rows} currency={base} max={max} previous={prev} yearly /> : <p className="px-5 py-10 text-center text-[13.5px] text-muted">{empty}</p>}
              </Panel>
            ))}
          </div>

          {c.changes.timing.length > 0 && (
            <Panel className="mt-6">
              <PanelHeader title="Only a different date" description="These change the total, but they're not savings or price increases. Yearly bills, for example, only count in the month they're paid." />
              <ChangeList rows={c.changes.timing} currency={base} max={max} previous={prev} />
            </Panel>
          )}
          {c.changes.same.length > 0 && (
            <Panel className="mt-6">
              <PanelHeader title="Same as last month" />
              <Table>
                <thead><tr><Th>Service</Th><Th align="right">Amount</Th></tr></thead>
                <tbody>{c.changes.same.map((x) => <Tr key={x.key}><Td>{x.href ? <Link href={x.href} className="font-medium hover:text-primary">{x.label}</Link> : x.label}</Td><Td align="right"><span className="num">{money(x.now)}</span></Td></Tr>)}</tbody>
              </Table>
            </Panel>
          )}
        </>
      )}
    </>
  );
}
