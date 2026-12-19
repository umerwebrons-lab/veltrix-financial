import Link from "next/link";
import { Download } from "lucide-react";
import { formatDate, monthStart } from "@/lib/dates";
import { formatMoney, sumMoney, toDecimal } from "@/lib/money";
import { cn } from "@/lib/utils";
import type { SpendEntry } from "@/server/finance/spend";
import type { conversions, Dimension, Names, ReportRow } from "@/server/queries/reports";
import { KIND_LABELS } from "@/server/reports/exports";
import { Mono } from "@/components/ui/primitives";
import { Money } from "@/components/ui/money";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { TONE_FILL, type ColumnPoint, type Tone } from "@/components/charts/ColumnChart";

export const BY_LABELS: Record<Dimension, string> = { vendor: "Vendor", category: "Category", subscription: "Subscription", department: "Department", month: "Month", entry: "Every entry" };

export function ReportNav({ current }: { current: "spend" | "month" | "forecast" | "rates" }) {
  const items = [["spend", "/reports", "Spend"], ["month", "/reports/month", "Month by month"], ["forecast", "/reports/forecast", "Forecast"], ["rates", "/reports/rates", "Exchange rates"]] as const;
  return (
    <nav aria-label="Reports" className="mb-5 flex gap-5 overflow-x-auto border-b border-line">
      {items.map(([key, href, label]) => (
        <Link key={key} href={href} aria-current={key === current ? "page" : undefined}
          className={cn("-mb-px border-b-2 px-0.5 whitespace-nowrap pb-2.5 text-[14px] font-medium", key === current ? "border-primary text-ink" : "border-transparent text-muted hover:text-ink")}>{label}</Link>
      ))}
    </nav>
  );
}

/** Plain links: the browser downloads the file, and the server checks permission again. */
export function ExportLinks({ report, params }: { report: string; params: Record<string, string | undefined> }) {
  const href = (format: string) => `/api/exports/${report}?${new URLSearchParams([...Object.entries(params).filter((e): e is [string, string] => !!e[1]), ["format", format]])}`;
  const cls = "inline-flex h-9 items-center gap-1.5 border border-line bg-surface px-3 text-[13.5px] font-medium text-ink hover:bg-wash";
  return (
    <div className="flex" role="group" aria-label="Export">
      <a href={href("xlsx")} download className={cn(cls, "rounded-l-[var(--radius-control)]")}><Download size={15} aria-hidden />Excel</a>
      <a href={href("csv")} download className={cn(cls, "-ml-px rounded-r-[var(--radius-control)]")} aria-label="Download CSV">CSV</a>
    </div>
  );
}

const gapList = (gaps: { currency: string; amount: string }[]) => gaps.map((g) => formatMoney(g.amount, g.currency)).join(" + ");

export function Gaps({ gaps, base, canFix }: { gaps: { currency: string; amount: string; count: number; since: string }[]; base: string; canFix: boolean }) {
  if (!gaps.length) return null;
  return (
    <div className="border-b border-warning/25 bg-warning-soft px-5 py-3 text-[13px] text-warning-ink">
      <p className="font-medium">Not included in these totals: {gapList(gaps)}</p>
      <p className="mt-0.5">There&apos;s no exchange rate into {base} for {gaps.length === 1 ? "that date" : "those dates"}. {canFix
        ? <Link href={`/reports/rates?currency=${gaps[0]!.currency}&date=${gaps[0]!.since}`} className="font-medium underline">Add a {gaps[0]!.currency} rate from {formatDate(gaps[0]!.since)}</Link>
        : "Ask a finance admin to add one."}</p>
    </div>
  );
}

export const monthPoints = (rows: ReportRow[], href: (month: string) => string | undefined): ColumnPoint[] => rows.map((m) => ({
  key: m.key, short: formatDate(m.key, { month: "short" }), long: m.label, amount: m.amount, href: href(m.key),
  note: m.gaps.length ? `${gapList(m.gaps)} not converted` : toDecimal(m.amount).lt(0) ? "More came back than was paid" : undefined,
}));

export const yearPoints = (rows: ReportRow[], href: (year: string) => string): ColumnPoint[] =>
  [...Map.groupBy(rows, (m) => m.key.slice(0, 4))].map(([year, ms]) => {
    const missing = ms.some((m) => m.gaps.length);
    return { key: year, short: year, long: year, amount: sumMoney(ms.map((m) => m.amount)).toString(), href: href(year), note: missing ? "Some amounts not converted" : undefined };
  });

const rowLink = (by: Dimension, r: ReportRow) => (!r.id ? null : by === "vendor" ? `/vendors/${r.id}` : by === "subscription" ? `/subscriptions/${r.id}` : null);

export function Breakdown({ rows, by, base, tone, total, totalLabel }: { rows: ReportRow[]; by: Dimension; base: string; tone: Tone; total: string; totalLabel: string }) {
  const max = rows.reduce((m, r) => Math.max(m, toDecimal(r.amount).toNumber()), 0);
  return (
    <Table>
      <thead><tr><Th>{BY_LABELS[by]}</Th><Th className="hidden w-2/5 sm:table-cell"><span className="sr-only">Compared</span></Th><Th align="right" className="hidden sm:table-cell">Share</Th><Th align="right">Amount</Th></tr></thead>
      <tbody>
        {rows.map((r) => {
          const href = rowLink(by, r), v = toDecimal(r.amount).toNumber();
          return (
            <Tr key={r.key}>
              <Td className="max-w-[16rem]">{href ? <Link href={href} className="font-medium break-words hover:text-primary">{r.label}</Link> : <span className={r.key === "none" ? "text-muted" : "font-medium break-words"}>{r.label}</span>}</Td>
              <Td className="hidden sm:table-cell">{v > 0 && <span aria-hidden className={cn("grow-x block h-2.5 rounded-r-[4px]", TONE_FILL[tone])} style={{ width: `max(2px, ${(v / max) * 100}%)` }} />}</Td>
              <Td align="right" className="hidden text-muted sm:table-cell">{toDecimal(r.share).gt(0) ? `${r.share}%` : "—"}</Td>
              <Td align="right"><Money amount={r.amount} currency={base} className="font-medium" />{r.gaps.length > 0 && <span className="block text-[12.5px] text-warning-ink">+ {gapList(r.gaps)} not converted</span>}</Td>
            </Tr>
          );
        })}
      </tbody>
      <tfoot><tr>
        <th scope="row" className="px-4 py-3 text-left font-semibold">{totalLabel}</th><td className="hidden sm:table-cell" /><td className="hidden sm:table-cell" />
        <td className="px-4 py-3 text-right font-semibold"><Money amount={total} currency={base} /></td>
      </tr></tfoot>
    </Table>
  );
}

const SOURCE: Record<SpendEntry["kind"], (id: string) => string> = {
  payment: (id) => `/payments/${id}`, refund: (id) => `/payments/${id}`, invoice: (id) => `/invoices/${id}`, credit: (id) => `/invoices/${id}`, balance: (id) => `/invoices/${id}`, renewal: (id) => `/renewals/${id}`, asset: () => "/domains",
};
const MAX_ROWS = 300;

/** Every amount behind a total, with the rate it was converted at. */
export function Entries({ entries, names, base, newestFirst = true }: { entries: SpendEntry[]; names: Names; base: string; newestFirst?: boolean }) {
  const shown = (newestFirst ? [...entries].reverse() : entries).slice(0, MAX_ROWS);
  const foreign = entries.some((e) => e.currency !== base);
  return (
    <>
      <Table>
        <thead><tr><Th>Date</Th><Th>For</Th><Th className="hidden md:table-cell">Category</Th>{foreign && <Th align="right" className="hidden sm:table-cell">Original</Th>}<Th align="right">Amount</Th></tr></thead>
        <tbody>
          {shown.map((e, i) => (
            <Tr key={`${e.sourceId}-${e.date}-${i}`}>
              <Td className="whitespace-nowrap"><Link href={SOURCE[e.kind](e.sourceId)} className="hover:text-primary">{formatDate(e.date)}</Link></Td>
              <Td>
                <span className="font-medium">{e.asset?.name ?? names.vendor.get(e.vendorId ?? "")}</span>
                <span className="block text-[12.5px] text-muted">{KIND_LABELS[e.kind]}{e.invoiceNumber && <>, <Mono>{e.invoiceNumber}</Mono></>}{e.subscriptionId && <>, {names.subscription.get(e.subscriptionId)}</>}</span>
              </Td>
              <Td className="hidden text-ink-2 md:table-cell">{e.asset ? "Domains and hosting" : names.category.get(e.categoryId ?? "") ?? <span className="text-faint">—</span>}</Td>
              {foreign && <Td align="right" className="hidden text-ink-2 sm:table-cell">{e.currency !== base && <><Money amount={e.amount.toString()} currency={e.currency} />{e.rate && <span className="block text-[12.5px] text-muted">at {toDecimal(e.rate.rate).toString()}</span>}</>}</Td>}
              <Td align="right">{e.base ? <Money amount={e.base.toString()} currency={base} className="font-medium" /> : <span className="text-[12.5px] text-warning-ink">{formatMoney(e.amount, e.currency)}<span className="block">no rate</span></span>}</Td>
            </Tr>
          ))}
        </tbody>
      </Table>
      {entries.length > MAX_ROWS && <p className="px-5 py-3 text-[13px] text-muted">Showing {MAX_ROWS} of {entries.length.toLocaleString("en-US")}. Export to get all of them.</p>}
    </>
  );
}

export function Conversions({ used, base }: { used: ReturnType<typeof conversions>; base: string }) {
  if (!used.length) return null;
  return (
    <div className="border-t border-line-soft px-5 py-3.5 text-[13px] text-muted">
      <p className="font-medium text-ink-2">Converted into {base}</p>
      <ul className="mt-1 flex flex-col gap-0.5">
        {used.map((c) => <li key={`${c.currency}${c.date}`} className="num">{formatMoney(c.original, c.currency)} at {c.rate} (rate from {formatDate(c.date)}) is {formatMoney(c.converted, base)}</li>)}
      </ul>
    </div>
  );
}

/** First and last day of a month, clipped to a range. */
export const monthWithin = (month: string, from: string, to: string) => {
  const end = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
  return { from: month < from ? from : monthStart(month), to: end > to ? to : end };
};
