import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight, CircleCheck, FileUp, Globe, Plus, Repeat, ShieldCheck } from "lucide-react";
import { requirePageSession } from "@/lib/auth/guard";
import { auditLabel } from "@/lib/audit-labels";
import { daysBetween, formatDate, monthStart, todayInTz } from "@/lib/dates";
import { formatMoney, sumMoney, toDecimal } from "@/lib/money";
import { periodLabel, reportRange } from "@/lib/periods";
import { hasPermission, ROLE_LABELS, ROLES, type Permission, type UserRole } from "@/lib/rbac";
import { listAuditEvents } from "@/server/queries/audit";
import { listBudgets } from "@/server/queries/budgets";
import { countMembersByRole, getDashboard } from "@/server/queries/dashboard";
import { listDocuments } from "@/server/queries/documents";
import { draftCount } from "@/server/queries/invoices";
import { getMonthComparison } from "@/server/queries/month";
import { countPendingApprovals } from "@/server/queries/renewals";
import { breakdown, getForecastReport, getSpendReport, missingRates, type Dimension, type ReportRow } from "@/server/queries/reports";
import { CashHorizon } from "@/components/dashboard/CashHorizon";
import { ChangeHeading, ChangeList, largest } from "@/components/dashboard/MonthChanges";
import { MonthPace } from "@/components/dashboard/MonthPace";
import { SpendLandscape, type MonthPoint } from "@/components/dashboard/SpendLandscape";
import { SpendRing, type Slice } from "@/components/dashboard/SpendRing";
import { UpcomingRenewals } from "@/components/dashboard/UpcomingRenewals";
import { ViewAs } from "@/components/dashboard/ViewAs";
import { SearchHint } from "@/components/dashboard/SearchHint";
import { CountUp } from "@/components/ui/CountUp";
import { Money } from "@/components/ui/money";
import { ButtonLink, EmptyState, Mono, Panel, PanelHeader } from "@/components/ui/primitives";
import { BudgetBar, HealthBadge } from "./budgets/parts";
import { deadlineLabel } from "./renewals/deadline";

export const metadata: Metadata = { title: "Dashboard" };

function Figure({ label, swatch, text, note, alert, href }: { label: string; swatch: string; text: string; note: React.ReactNode; alert?: boolean; href: string }) {
  return (
    <Link href={href} className="lift group block min-w-0 rounded-[var(--radius-panel)] border border-line bg-surface px-5 py-4 shadow-[var(--shadow-panel)]">
      <p className="flex items-center gap-2 text-[13px] text-muted"><span aria-hidden className={`size-2.5 rounded-[3px] ${swatch}`} />{label}<ChevronRight size={15} aria-hidden className="ml-auto text-faint opacity-0 transition-opacity group-hover:opacity-100" /></p>
      <p className={`mt-2 font-display text-[26px] leading-none font-extrabold tracking-[-0.03em] ${alert ? "text-danger-ink" : ""}`}><CountUp text={text} /></p>
      <p className="mt-2 text-[12.5px] text-muted">{note}</p>
    </Link>
  );
}

function greeting(timezone: string): string {
  const h = Number(new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "numeric", hourCycle: "h23" }).format(new Date()));
  return h < 5 ? "Working late" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}
const More = ({ href, children }: { href: string; children: string }) => <Link href={href} className="text-[13px] font-medium text-primary hover:underline">{children}</Link>;

const PAST = 8, AHEAD = 3, SLICES = 5;

/** The largest groups by name, the rest together. Groups that only got money back aren't part of a whole. */
function slices(rows: ReportRow[], base: string): Slice[] {
  const real = rows.filter((r) => toDecimal(r.amount).gt(0)), rest = real.slice(SLICES);
  const out = real.slice(0, SLICES).map((r) => ({ key: r.key, label: r.label, share: Number(r.share), amount: formatMoney(r.amount, base) }));
  if (rest.length === 0) return out;
  const amount = sumMoney(rest.map((r) => r.amount)), all = sumMoney(real.map((r) => r.amount));
  return [...out, { key: "rest", label: "Everything else", share: Number(amount.div(all).mul(100).toFixed(1)), amount: formatMoney(amount, base) }];
}

function monthPoints(paid: ReportRow[], expected: ReportRow[], base: string, now: string): MonthPoint[] {
  const ahead = new Map(expected.map((m) => [m.key, m]));
  const months = [...paid.slice(-(PAST + 1)), ...expected.filter((m) => m.key > now).slice(0, AHEAD).map((m) => ({ ...m, amount: "0" }))];
  return months.map((m) => {
    const later = ahead.get(m.key)?.amount ?? "0", n = (v: string) => Math.max(0, toDecimal(v).toNumber());
    return { key: m.key, short: formatDate(m.key, { month: "short" }), long: m.label, paid: n(m.amount), expected: n(later), paidText: formatMoney(m.amount, base), expectedText: formatMoney(later, base),
      now: m.key === now, href: m.key <= now ? `/reports/month?month=${m.key.slice(0, 7)}` : "/reports/forecast" };
  });
}

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ as?: string }> }) {
  const s = await requirePageSession("dashboard:read");
  const { as } = await searchParams;
  // Only ever shows less: a super admin can look at the dashboard the way another access level gets it.
  const role: UserRole = s.role === "owner" && (ROLES as readonly string[]).includes(as ?? "") ? (as as UserRole) : s.role;
  const may = (p: Permission) => hasPermission(role, p);
  const today = todayInTz(s.timezone), base = s.baseCurrency, org = s.organizationId, thisMonth = monthStart(today);
  const seeMoney = may("payment:read") && may("report:read"), when = <T,>(ok: boolean, load: () => Promise<T>) => (ok ? load() : Promise.resolve(null));

  const [d, spend, forecast, month, budgets, approvals, documents, drafts, rates, activity, members] = await Promise.all([
    getDashboard(s, today),
    when(seeMoney, () => getSpendReport(s, reportRange({ range: "12m" }, today), "paid", "month")),
    when(seeMoney, () => getForecastReport(s, 12, "month", today)),
    when(seeMoney, () => getMonthComparison(s, thisMonth, today)),
    when(may("budget:read"), () => listBudgets(s, today)),
    when(may("approval:act"), () => countPendingApprovals(org)),
    when(may("document:review"), () => listDocuments(org, { filter: "review" })),
    when(may("invoice:write"), () => draftCount(org)),
    when(may("budget:write"), () => missingRates(s, today)),
    when(may("audit:read"), () => listAuditEvents(org, s.timezone, {})),
    when(may("team:manage"), () => countMembersByRole(org)),
  ]);
  const p = d.position, money = (v: string) => formatMoney(v, base);
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

  const todo = ([
    [approvals ?? 0, (n) => `${plural(n, "approval is", "approvals are")} waiting for a decision`, "/approvals"],
    [documents?.length ?? 0, (n) => `${plural(n, "uploaded document needs", "uploaded documents need")} a check`, "/documents"],
    [drafts ?? 0, (n) => `${plural(n, "invoice is", "invoices are")} still a draft`, "/invoices?filter=draft"],
    [p.lapsed, (n) => `${plural(n, "domain or hosting plan has", "domains and hosting plans have")} passed the expiration date`, "/domains?view=expired"],
    [forecast?.withoutInvoice ?? 0, (n) => `${plural(n, "billing date", "billing dates")} passed without an invoice`, "/renewals?view=past"],
    [budgets?.filter((b) => b.running && b.health !== "on_track").length ?? 0, (n) => `${plural(n, "budget is", "budgets are")} over or close to the limit`, "/budgets"],
    [rates?.length ?? 0, (n) => `${plural(n, "currency has", "currencies have")} no exchange rate for some dates`, "/reports/rates"],
  ] as [number, (n: number) => string, string][]).filter(([n]) => n > 0);

  const points = spend && forecast ? monthPoints(spend.months, forecast.months, base, thisMonth) : [];
  const money3d = points.some((m) => m.paid > 0 || m.expected > 0);
  const rings = spend ? (["category", "vendor", "subscription"] as const satisfies readonly Dimension[]).map((by) => ({ key: by, label: { category: "Category", vendor: "Vendor", subscription: "Service" }[by], slices: slices(breakdown(spend.entries, by, spend.names), base) })) : [];
  const name = (m: string) => formatDate(m, { month: "long" });
  const upcoming = d.upcoming.map((u) => ({
    ...u, detail: u.kind === "renewal" ? (u.status === "renewed" ? "" : deadlineLabel(today, u.noticeDeadline).text.toLowerCase()) : u.autoRenew ? "renews by itself" : "renew it by this date",
  }));
  const paidList = s.invoicesArrivePaid && d.overdue.length === 0;

  return (
    <>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[14px] font-medium text-primary">{greeting(s.timezone)}, {s.name.split(/\s+/)[0]}</p>
          <h1 className="text-[26px] leading-tight font-extrabold">Financial position</h1>
          <p className="mt-1 text-[14px] text-muted">{formatDate(today, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}, amounts in {base}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Link href="/account" className="inline-flex items-center gap-1.5 rounded-full bg-primary-soft px-3 py-1 text-[13px] font-medium text-primary transition-colors hover:bg-[#E0E7FF]"><ShieldCheck size={15} aria-hidden />{ROLE_LABELS[s.role]}</Link>
          {s.role === "owner" && <ViewAs value={role} roles={ROLES.map((r) => ({ value: r, label: ROLE_LABELS[r] }))} />}
          {may("invoice:write") && <ButtonLink href="/invoices/new">Add invoice</ButtonLink>}
        </div>
      </div>
      <QuickActions may={may} />
      {role !== s.role && <p role="status" className="mb-5 rounded-[var(--radius-control)] bg-primary-soft px-4 py-2.5 text-[13.5px] text-ink-2">This is the dashboard {ROLE_LABELS[role].toLowerCase()}s see. Your own access hasn&apos;t changed. <Link href="/" className="font-medium text-primary underline">Back to yours</Link></p>}

      {seeMoney && (
        <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Figure label="Paid this month" swatch="bg-success" href="/payments" text={money(p.paidThisMonth)} note={p.refundsThisMonth !== "0" ? <>Refunds received <Money amount={p.refundsThisMonth} currency={base} /></> : "Verified payments only"} />
          <Figure label="Outstanding" swatch="bg-primary" href="/invoices?filter=unpaid" text={money(p.outstanding)} note="Approved invoices not yet paid" />
          <Figure label="Overdue" swatch="bg-danger" href="/invoices?filter=overdue" text={money(p.overdue)} alert={!toDecimal(p.overdue).isZero()} note={`${plural(p.overdueCount, "invoice", "invoices")} past due`} />
          <Figure label="Expected next 30 days" swatch="hatch-forecast" href="/renewals" text={money(p.forecast30)} note="Subscriptions, domains and hosting" />
        </div>
      )}

      <div className={seeMoney ? "grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]" : ""}>
        {seeMoney && (
          <Panel className="p-5">
            <h2 className="mb-4 text-[15px] font-bold">Spending over time</h2>
            {!money3d ? <EmptyState title="No spending to show yet" body="Paid invoices and expected renewals appear here, month by month." /> : <>
            <SpendLandscape points={points} currency={base} />
            <div className="mt-5 border-t border-line-soft pt-4">
              <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-[14px] font-bold">Day by day</h3>
                <p className="text-[12.5px] text-muted">45 days back and 45 ahead</p>
              </div>
              <CashHorizon {...d.horizon} currency={base} />
            </div></>}
            {p.otherCurrencies.length > 0 && <p className="mt-4 text-[12.5px] text-muted">The figures at the top and the daily chart are {base} only. Everything else includes {p.otherCurrencies.join(", ")}, converted at recorded exchange rates.</p>}
          </Panel>
        )}
        <Panel>
          <PanelHeader title="Upcoming renewals" actions={<More href="/renewals">All renewals</More>} />
          {p.lapsed > 0 && (
            <p className="border-b border-line-soft bg-warning-soft px-5 py-2.5 text-[13px] text-warning-ink">
              {p.lapsed === 1 ? "1 domain or hosting plan has" : `${p.lapsed} domains and hosting plans have`} passed the expiration date. <Link href="/domains?view=expired" className="font-medium underline">Check {p.lapsed === 1 ? "it" : "them"}</Link>
            </p>
          )}
          {d.upcoming.length > 0 ? <UpcomingRenewals items={upcoming} today={today} />
            : p.activeSubscriptions > 0 ? <EmptyState title="No renewals coming up" body="None of the active subscriptions bills in the next 12 months." action={<ButtonLink href="/subscriptions" variant="secondary">View subscriptions</ButtonLink>} />
            : <EmptyState title="No renewals scheduled" body="Add a subscription with its billing cycle so its renewals can be scheduled." action={may("subscription:write") && <ButtonLink href="/subscriptions/new" variant="secondary">Add subscription</ButtonLink>} />}
        </Panel>
      </div>

      {month && spend && (money3d || Object.values(month.changes).some((x) => x.length)) && (
        <div className="mt-6 grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <Panel>
            <PanelHeader title={`${name(month.month)} against ${name(month.previous)}`} description={month.running ? "What's still due this month is included, and bills that only moved to another date aren't counted as savings." : undefined} actions={<More href="/reports/month">Full comparison</More>} />
            <div className="p-5"><MonthPace before={month.pace.before} paid={month.pace.paid} expected={month.pace.expected} names={{ before: name(month.previous), now: name(month.month) }} currency={base} /></div>
            <div className="grid border-t border-line-soft md:grid-cols-2 md:divide-x md:divide-line-soft">
              {([[true, month.changes.up, month.up], [false, month.changes.down, month.down]] as const).map(([up, rows, total]) => (
                <div key={String(up)} className="min-w-0 max-md:border-b max-md:border-line-soft">
                  <div className="px-5 pt-4 pb-1"><ChangeHeading up={up} amount={total} currency={base} /></div>
                  {rows.length ? <ChangeList rows={rows.slice(0, 3)} currency={base} max={largest(month.changes.up, month.changes.down)} previous={name(month.previous)} /> : <p className="px-5 py-6 text-[13px] text-muted">{up ? "No service costs more than last month." : "No service costs less than last month."}</p>}
                </div>
              ))}
            </div>
          </Panel>
          <Panel>
            <PanelHeader title="Where the money went" description="Paid in the last 12 months" actions={<More href="/reports">Reports</More>} />
            {rings[0]!.slices.length ? <SpendRing views={rings} total={money(spend.total)} /> : <EmptyState title="Nothing paid yet" body="Verified payments appear here, split by category, vendor and service." />}
          </Panel>
        </div>
      )}

      <div className={`mt-6 grid grid-cols-1 items-start gap-6 ${seeMoney || activity ? "lg:grid-cols-2" : ""}`}>
        <div className="flex min-w-0 flex-col gap-6">
        <Panel>
          <PanelHeader title="Needs attention" actions={todo.length > 0 && <span className="num rounded-full bg-warning-soft px-2 text-[12px] font-semibold leading-5 text-warning-ink">{todo.length}</span>} />
          {todo.length === 0 ? <p className="flex items-center justify-center gap-2 px-5 py-8 text-[13.5px] text-muted"><CircleCheck size={17} aria-hidden className="text-success" />Nothing is waiting for you.</p> : (
            <ul className="divide-y divide-line-soft">
              {todo.map(([n, text, href]) => <li key={href}><Link href={href} className="group flex items-center justify-between gap-3 px-5 py-3 text-[13.5px] transition-colors hover:bg-canvas"><span>{text(n)}</span><ChevronRight size={16} aria-hidden className="shrink-0 text-faint transition-transform group-hover:translate-x-0.5" /></Link></li>)}
            </ul>
          )}
        </Panel>

        {budgets && budgets.length > 0 && (
          <Panel>
            <PanelHeader title="Budgets" actions={<More href="/budgets">All budgets</More>} />
            <ul className="divide-y divide-line-soft">
              {budgets.slice(0, 4).map((b) => (
                <li key={b.budget.id} className="px-5 py-3.5">
                  <div className="mb-2 flex items-center justify-between gap-3"><Link href={`/budgets/${b.budget.id}`} className="truncate font-medium hover:text-primary">{b.budget.name}</Link><HealthBadge b={b} /></div>
                  <BudgetBar b={b} />
                  <p className="num mt-1.5 text-[12.5px] text-muted">{formatMoney(b.spent, b.budget.currencyCode)} of {formatMoney(b.limit, b.budget.currencyCode)} paid, {periodLabel(b.period)}</p>
                </li>
              ))}
            </ul>
          </Panel>
        )}

        {members && (
          <Panel>
            <PanelHeader title="Access levels" description="Who can do what in this organization." actions={<More href="/team">Manage team</More>} />
            <ul className="grid gap-x-8 px-5 py-3 sm:grid-cols-2">
              {ROLES.map((r) => <li key={r} className="flex items-center justify-between py-1.5 text-[13.5px]"><span className={members[r] ? "" : "text-muted"}>{ROLE_LABELS[r]}</span><span className={`num ${members[r] ? "font-semibold" : "text-muted"}`}>{members[r] ?? 0}</span></li>)}
            </ul>
          </Panel>
        )}
        </div>
        <div className="flex min-w-0 flex-col gap-6">
        {seeMoney && (paidList ? (
          <Panel>
            <PanelHeader title="Recently paid" actions={<More href="/payments">All payments</More>} />
            {d.recentPayments.length === 0 ? <EmptyState title="No payments yet" body="Upload an invoice you've paid, and its payment appears here." action={may("document:upload") && <ButtonLink href="/documents" variant="secondary">Upload invoices</ButtonLink>} /> : (
              <ul className="divide-y divide-line-soft">
                {d.recentPayments.map((x) => (
                  <li key={x.id} className="flex items-center gap-4 px-5 py-3">
                    <div className="min-w-0 flex-1">
                      <Link href={`/payments/${x.id}`} className="block truncate font-medium hover:text-primary">{x.vendor}</Link>
                      <p className="truncate text-[12.5px] text-muted">{x.invoices && <><Mono>{x.invoices}</Mono>, </>}paid {formatDate(x.date)}</p>
                    </div>
                    <Money amount={x.amount} currency={x.currency} className="font-medium" />
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        ) : (
          <Panel>
            <PanelHeader title="Overdue invoices" description="Approved invoices past their due date with a balance remaining." actions={<More href="/invoices?filter=all">All invoices</More>} />
            {d.overdue.length === 0 ? <EmptyState title="Nothing overdue" body="Every approved invoice with a due date in the past has been paid." /> : (
              <ul className="divide-y divide-line-soft">
                {d.overdue.map((i) => (
                  <li key={i.id} className="flex items-center gap-4 px-5 py-3">
                    <div className="min-w-0 flex-1">
                      <Link href={`/invoices/${i.id}`} className="block truncate font-medium hover:text-primary">{i.vendor}</Link>
                      <p className="text-[12.5px] text-muted"><Mono>{i.number}</Mono>, due {formatDate(i.dueDate)}, {plural(daysBetween(i.dueDate!, today), "day", "days")} late</p>
                    </div>
                    <Money amount={i.balance} currency={i.currency} className="font-medium text-danger-ink" />
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        ))}

        {activity && (
          <Panel>
            <PanelHeader title="Recent activity" actions={<More href="/audit">Audit log</More>} />
            <ul className="divide-y divide-line-soft">
              {activity.rows.slice(0, 6).map((e) => (
                <li key={e.id} className="flex items-baseline justify-between gap-4 px-5 py-2.5 text-[13.5px]">
                  <span className="min-w-0 truncate"><span className="font-medium">{e.name ?? (e.email === "system" ? "Veltrix" : e.email)}</span> <span className="text-muted">{auditLabel(e.action)}</span></span>
                  <time dateTime={e.at.toISOString()} className="shrink-0 text-[12.5px] text-muted">{new Intl.DateTimeFormat("en-GB", { timeZone: s.timezone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(e.at)}</time>
                </li>
              ))}
            </ul>
          </Panel>
        )}

        </div>
      </div>
    </>
  );
}

/** The things people come here to do most, each only if their access level allows it. */
function QuickActions({ may }: { may: (p: Permission) => boolean }) {
  const actions = ([
    ["Upload invoices", "/documents", FileUp, may("document:upload")],
    ["Add subscription", "/subscriptions/new", Repeat, may("subscription:write")],
    ["Add domain or hosting", "/domains/new", Globe, may("subscription:write")],
    ["Record a payment", "/payments/new", Plus, may("payment:write")],
  ] as const).filter((a) => a[3]);
  return (
    <nav aria-label="Quick actions" className="mb-6 flex flex-wrap gap-2">
      {actions.map(([label, href, Icon]) => (
        <Link key={href} href={href} className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-3.5 py-1.5 text-[13px] font-medium text-ink-2 transition-colors hover:border-[#C7D2FE] hover:bg-primary-soft hover:text-primary">
          <Icon size={15} aria-hidden />{label}
        </Link>
      ))}
      <SearchHint />
    </nav>
  );
}
