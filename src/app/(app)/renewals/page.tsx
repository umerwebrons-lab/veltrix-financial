import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { requirePageSession, can } from "@/lib/auth/guard";
import { countSoon, lastRenewalRun, listCalendar, listRenewals, RENEWAL_VIEWS, SOON_DAYS, type RenewalRow, type RenewalView } from "@/server/queries/renewals";
import { addDaysIso, daysBetween, formatDate, monthStart, todayInTz } from "@/lib/dates";
import { sumMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { Panel, PageHeader, EmptyState, ButtonLink, Mono } from "@/components/ui/primitives";
import { Table, Th, Td, Tr } from "@/components/ui/table";
import { Badge, StatusBadge } from "@/components/ui/status";
import { Money } from "@/components/ui/money";
import { FilterTabs } from "@/components/ui/filters";
import { Deadline, deadlineLabel } from "./deadline";

export const metadata: Metadata = { title: "Renewals" };
const LABELS: Record<RenewalView | "calendar", string> = { soon: "Decide soon", quarter: "Next 90 days", year: "Next 12 months", past: "Past", calendar: "Calendar" };
const EMPTY: Record<RenewalView, [string, string]> = {
  soon: ["Nothing to decide right now", `Renewals show up here when they need approval, or when the last day to cancel is ${SOON_DAYS} days away or less.`],
  quarter: ["No renewals in the next 90 days", "Renewals are scheduled from each subscription's billing terms."],
  year: ["No renewals scheduled", "Renewals are scheduled from each subscription's billing terms."],
  past: ["No past renewals", "Billing dates move here once they've passed."],
};

const month = (d: string) => formatDate(d, { month: "long", year: "numeric" });

/** Totals per currency: amounts in different currencies are never added together. */
function Totals({ rows }: { rows: RenewalRow[] }) {
  const byCurrency = Map.groupBy(rows, (r) => r.currency);
  return <>{[...byCurrency].map(([c, rs], i) => <span key={c}>{i > 0 && " + "}<Money amount={sumMoney(rs.map((r) => r.amount)).toString()} currency={c} /></span>)}</>;
}

function RowStatus({ r, today }: { r: RenewalRow; today: string }) {
  if (r.invoiceId) return <Badge tone="paid">{r.invoiceStatus === "paid" ? "Paid" : "Invoiced"}</Badge>;
  if (r.date < today && ["scheduled", "renewed"].includes(r.status)) return <Badge tone="warning">Invoice expected</Badge>;
  if (r.status === "renewed") return <Badge tone="paid">Confirmed</Badge>;
  return <StatusBadge status={r.status} />;
}

/** On a phone the table would push the amount off-screen, so each renewal becomes a two-line row. */
function List({ rows, today, view }: { rows: RenewalRow[]; today: string; view: RenewalView }) {
  const groups = [...Map.groupBy(rows, (r) => month(r.date))];
  const decided = (r: RenewalRow) => view === "past" || !["scheduled", "awaiting_approval"].includes(r.status);
  return (
    <>
      <div className="md:hidden">
        {groups.map(([label, rs]) => (
          <section key={label}>
            {view !== "soon" && (
              <div className="flex items-baseline justify-between gap-3 border-b border-line-soft px-5 pt-5 pb-2">
                <h2 className="text-[14px] font-bold">{label}</h2>
                {view !== "past" && <p className="text-[12.5px] text-muted"><Totals rows={rs} /></p>}
              </div>
            )}
            <ul className="divide-y divide-line-soft border-b border-line-soft">
              {rs.map((r) => {
                const l = deadlineLabel(today, r.noticeDeadline);
                return (
                  <li key={r.id}>
                    <Link href={`/renewals/${r.id}`} className="block px-5 py-3.5">
                      <span className="flex justify-between gap-3 text-[14px] font-medium"><span className="min-w-0 truncate">{r.subscription}</span><Money amount={r.amount} currency={r.currency} className="shrink-0" /></span>
                      <span className="mt-1.5 flex items-center justify-between gap-3">
                        <span className="text-[12.5px] text-muted">{formatDate(r.date)}{!decided(r) && <span className={`block ${l.tone}`}>{l.text}</span>}</span>
                        <RowStatus r={r} today={today} />
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
      <div className="hidden md:block">
        <Table>
          <thead><tr><Th>Billing date</Th><Th>Subscription</Th><Th>Last day to cancel</Th><Th>Status</Th><Th align="right">Expected</Th></tr></thead>
          {groups.map(([label, rs]) => (
            <tbody key={label}>
              {view !== "soon" && (
                <tr>
                  <th scope="rowgroup" colSpan={4} className="border-b border-line-soft px-4 pt-5 pb-2 text-left font-display text-[14px] font-bold">{label}</th>
                  <td className="border-b border-line-soft px-4 pt-5 pb-2 text-right text-[12.5px] text-muted">{view !== "past" && <Totals rows={rs} />}</td>
                </tr>
              )}
              {rs.map((r) => (
                <Tr key={r.id}>
                  <Td><Link href={`/renewals/${r.id}`} className="font-medium hover:text-primary">{formatDate(r.date)}</Link></Td>
                  <Td>
                    <Link href={`/renewals/${r.id}`} className="font-medium hover:text-primary">{r.subscription}</Link>
                    <p className="text-[12.5px] text-muted">{r.vendor}{r.trial && ", trial"}</p>
                  </Td>
                  <Td><Deadline today={today} date={r.noticeDeadline} decided={decided(r)} /></Td>
                  <Td><RowStatus r={r} today={today} />{r.invoiceId && <p className="mt-0.5"><Mono>{r.invoiceNumber}</Mono></p>}</Td>
                  <Td align="right"><Money amount={r.amount} currency={r.currency} className="font-medium" /></Td>
                </Tr>
              ))}
            </tbody>
          ))}
        </Table>
      </div>
    </>
  );
}

type Entry = { key: string; kind: "billing" | "deadline"; r: RenewalRow };

function EntryLink({ e }: { e: Entry }) {
  const billing = e.kind === "billing";
  return (
    <Link href={`/renewals/${e.r.id}`} title={billing ? `${e.r.subscription} bills` : `Last day to cancel ${e.r.subscription}`}
      className={cn("flex min-w-0 items-center gap-1.5 rounded-[4px] px-1.5 py-[3px] text-[12px] leading-tight hover:underline", billing ? "bg-secondary-soft text-secondary" : "bg-warning-soft text-warning-ink")}>
      <span aria-hidden className={cn("size-2 shrink-0", billing ? "hatch-forecast rounded-[2px]" : "rounded-full border-2 border-current")} />
      <span className="truncate">{billing ? e.r.subscription : <><span className="font-semibold">Cancel by:</span> {e.r.subscription}</>}</span>
    </Link>
  );
}

function Calendar({ first, today, rows }: { first: string; today: string; rows: RenewalRow[] }) {
  const weekday = (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7; // weeks start on Monday
  const next = monthStart(addDaysIso(first, 32)), prev = monthStart(addDaysIso(first, -1));
  const weeks = Math.ceil((weekday + daysBetween(first, next)) / 7);
  const entries = new Map<string, Entry[]>();
  const add = (day: string, e: Entry) => entries.set(day, [...(entries.get(day) ?? []), e]);
  for (const r of rows) {
    if (r.noticeDeadline !== r.date && ["scheduled", "awaiting_approval"].includes(r.status)) add(r.noticeDeadline, { key: `${r.id}:d`, kind: "deadline", r });
    add(r.date, { key: r.id, kind: "billing", r });
  }
  const billed = rows.filter((r) => r.date >= first && r.date < next);
  const days = Array.from({ length: weeks * 7 }, (_, i) => addDaysIso(first, i - weekday));
  const inMonth = days.filter((d) => d >= first && d < next && entries.has(d));
  const nav = "grid size-8 place-items-center rounded-[var(--radius-control)] border border-line text-ink-2 hover:bg-wash";

  return (
    <div className="p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Link href={`/renewals?view=calendar&month=${prev.slice(0, 7)}`} className={nav} aria-label={month(prev)}><ChevronLeft size={16} /></Link>
          <Link href={`/renewals?view=calendar&month=${next.slice(0, 7)}`} className={nav} aria-label={month(next)}><ChevronRight size={16} /></Link>
          <h2 className="ml-2 text-[17px] font-bold">{month(first)}</h2>
        </div>
        <p className="text-[13px] text-muted">{billed.length ? <>Expected this month: <span className="font-medium text-ink"><Totals rows={billed} /></span></> : "Nothing bills this month"}</p>
      </div>
      <div className="hidden md:block">
        <div className="grid grid-cols-7 border-b border-line pb-1.5 text-[12.5px] text-muted">{["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <span key={d} className="px-2">{d}</span>)}</div>
        <div className="grid grid-cols-7 border-l border-line-soft">
          {days.map((d) => {
            const out = d < first || d >= next;
            return (
              <div key={d} className={cn("min-h-24 min-w-0 border-r border-b border-line-soft p-1.5", out && "bg-canvas")}>
                <p className={cn("num mb-1 text-[12.5px]", out ? "text-faint" : "text-ink-2")}>
                  {d === today ? <span className="inline-grid size-5.5 place-items-center rounded-full bg-primary font-semibold text-white" aria-label="Today">{Number(d.slice(8))}</span> : <span className="px-1">{Number(d.slice(8))}</span>}
                </p>
                <div className="flex flex-col gap-1">{entries.get(d)?.map((e) => <EntryLink key={e.key} e={e} />)}</div>
              </div>
            );
          })}
        </div>
      </div>
      <ul className="flex flex-col gap-3 md:hidden">
        {inMonth.map((d) => (
          <li key={d} className="flex gap-3">
            <span className="w-14 shrink-0 text-[13px] text-muted">{formatDate(d, { weekday: "short", day: "numeric" })}</span>
            <div className="flex min-w-0 flex-1 flex-col gap-1">{entries.get(d)!.map((e) => <EntryLink key={e.key} e={e} />)}</div>
          </li>
        ))}
      </ul>
      <p className="mt-4 flex flex-wrap gap-x-5 gap-y-1 text-[12.5px] text-muted">
        <span className="flex items-center gap-1.5"><span aria-hidden className="hatch-forecast size-2.5 rounded-[2px]" />Expected billing date</span>
        <span className="flex items-center gap-1.5"><span aria-hidden className="size-2.5 rounded-full border-2 border-warning-ink" />Last day to cancel</span>
      </p>
    </div>
  );
}

export default async function RenewalsPage({ searchParams }: { searchParams: Promise<{ view?: string; month?: string }> }) {
  const s = await requirePageSession("renewal:read");
  const sp = await searchParams;
  const today = todayInTz(s.timezone);
  const calendar = sp.view === "calendar";
  const view = (RENEWAL_VIEWS as readonly string[]).includes(sp.view ?? "") ? (sp.view as RenewalView) : "quarter";
  const first = /^20\d\d-(0[1-9]|1[0-2])$/.test(sp.month ?? "") ? `${sp.month}-01` : monthStart(today);
  const [rows, soon, run] = await Promise.all([
    calendar ? listCalendar(s.organizationId, first, addDaysIso(monthStart(addDaysIso(first, 32)), -1)) : listRenewals(s.organizationId, view, today),
    countSoon(s.organizationId, today),
    lastRenewalRun(s.organizationId),
  ]);
  const lastRun = run.at;
  const stale = lastRun ? Date.parse(`${today}T00:00:00Z`) - lastRun.getTime() > 2 * 86_400_000 : run.expected;
  const [emptyTitle, emptyBody] = EMPTY[view];

  return (
    <>
      <PageHeader title="Renewals" description="What's expected to bill next, and how long you have to cancel. These are forecasts, not invoices." />
      <Panel>
        <div className="border-b border-line-soft px-5 py-3">
          <FilterTabs base="/renewals" param="view" current={calendar ? "calendar" : view}
            items={[...(["quarter", "soon", "year", "past"] as const).map((k) => ({ key: k, label: LABELS[k], count: k === "soon" ? soon : undefined })), { key: "calendar", label: LABELS.calendar }]} />
        </div>
        {calendar ? <Calendar first={first} today={today} rows={rows} />
          : rows.length ? <List rows={rows} today={today} view={view} />
          : <EmptyState title={emptyTitle} body={emptyBody} action={view !== "soon" && can(s, "subscription:write") ? <ButtonLink href="/subscriptions/new" variant="secondary">Add subscription</ButtonLink> : undefined} />}
      </Panel>
      <p className={cn("mt-3 text-[12.5px]", stale ? "text-warning-ink" : "text-muted")}>
        {stale
          ? lastRun ? `Reminders last ran on ${formatDate(lastRun.toISOString())}. Check that the background worker is running.` : "Reminders haven't run yet. They're sent by the background worker."
          : !lastRun ? "Reminders go out each morning from 07:00."
          : `Reminders last ran ${new Intl.DateTimeFormat("en-GB", { timeZone: s.timezone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(lastRun)}.`}
      </p>
    </>
  );
}
