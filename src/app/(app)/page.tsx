import type { Metadata } from "next";
import Link from "next/link";
import { requirePageSession } from "@/lib/auth/guard";
import { getDashboard } from "@/server/queries/dashboard";
import { todayInTz, formatDate, daysBetween } from "@/lib/dates";
import { Panel, PanelHeader, EmptyState, Mono, ButtonLink } from "@/components/ui/primitives";
import { Money } from "@/components/ui/money";
import { StatusBadge } from "@/components/ui/status";
import { CashHorizon } from "@/components/dashboard/CashHorizon";
import { hasPermission } from "@/lib/rbac";

export const metadata: Metadata = { title: "Dashboard" };

function Figure({ label, swatch, children, note }: { label: string; swatch: string; children: React.ReactNode; note?: React.ReactNode }) {
  return (
    <div className="min-w-0 px-5 py-4 first:pl-0 sm:border-l sm:border-line-soft sm:first:border-l-0">
      <p className="flex items-center gap-2 text-[13px] text-muted"><span aria-hidden className={`size-2.5 rounded-[3px] ${swatch}`} />{label}</p>
      <p className="mt-1.5 font-display text-[26px] font-extrabold leading-none tracking-[-0.03em]">{children}</p>
      {note && <p className="mt-1.5 text-[12.5px] text-muted">{note}</p>}
    </div>
  );
}

export default async function DashboardPage() {
  const s = await requirePageSession("dashboard:read");
  const today = todayInTz(s.timezone);
  const d = await getDashboard(s, today);
  const p = d.position;
  const seeMoney = hasPermission(s.role, "payment:read");

  return (
    <>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[26px] font-extrabold leading-tight">Financial position</h1>
          <p className="mt-1 text-[14px] text-muted">{formatDate(today, { weekday: "long", day: "numeric", month: "long", year: "numeric" })} · amounts in {d.base}</p>
        </div>
        {hasPermission(s.role, "invoice:write") && <ButtonLink href="/invoices/new">Add invoice</ButtonLink>}
      </div>

      <Panel className="px-6 pt-5 pb-6">
        {seeMoney && (
          <div className="grid grid-cols-1 border-b border-line-soft pb-5 sm:grid-cols-2 xl:grid-cols-4">
            <Figure label="Paid this month" swatch="bg-success"
              note={p.refundsThisMonth !== "0" ? <>Refunds received <Money amount={p.refundsThisMonth} currency={d.base} /></> : "Verified payments only"}>
              <Money amount={p.paidThisMonth} currency={d.base} />
            </Figure>
            <Figure label="Outstanding" swatch="bg-primary" note="Approved invoices not yet paid">
              <Money amount={p.outstanding} currency={d.base} />
            </Figure>
            <Figure label="Overdue" swatch="bg-danger" note={`${p.overdueCount} ${p.overdueCount === 1 ? "invoice" : "invoices"} past due`}>
              <span className={p.overdue !== "0" ? "text-danger-ink" : undefined}><Money amount={p.overdue} currency={d.base} /></span>
            </Figure>
            <Figure label="Expected next 30 days" swatch="hatch-forecast" note={`Forecast from ${p.activeSubscriptions} active subscriptions`}>
              <Money amount={p.forecast30} currency={d.base} />
            </Figure>
          </div>
        )}
        <div className="pt-5">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-[15px] font-bold">Cash horizon</h2>
            <p className="flex items-center gap-4 text-[12.5px] text-muted">
              <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-[2px] bg-success" />Paid</span>
              <span className="flex items-center gap-1.5"><span className="hatch-forecast size-2.5 rounded-[2px]" />Expected renewals</span>
            </p>
          </div>
          <CashHorizon {...d.horizon} currency={d.base} />
        </div>
        {p.otherCurrencies.length > 0 && (
          <p className="mt-4 text-[12.5px] text-muted">Figures above are {d.base} only. Activity in {p.otherCurrencies.join(", ")} appears in Reports, converted at recorded exchange rates.</p>
        )}
      </Panel>

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <Panel>
          <PanelHeader title="Upcoming renewals" description="Cancel before the notice deadline to avoid being billed."
            actions={<Link href="/renewals" className="text-[13px] font-medium text-primary hover:underline">Renewal planner</Link>} />
          {d.upcoming.length === 0 ? (
            p.activeSubscriptions > 0
              ? <EmptyState title="No renewals scheduled yet" body="Renewal scheduling from each subscription's billing terms arrives with the renewal engine (M4)." action={<ButtonLink href="/subscriptions" variant="secondary">View subscriptions</ButtonLink>} />
              : <EmptyState title="No renewals scheduled" body="Add a subscription with its billing cycle so its renewals can be scheduled." action={<ButtonLink href="/subscriptions/new" variant="secondary">Add subscription</ButtonLink>} />
          ) : (
            <ul className="divide-y divide-line-soft">
              {d.upcoming.map((r) => {
                const toNotice = daysBetween(today, r.noticeDeadline);
                return (
                  <li key={r.id} className="flex items-center gap-4 px-5 py-3">
                    <div className="w-12 shrink-0 text-center">
                      <p className="text-[11.5px] text-muted">{formatDate(r.date, { month: "short" })}</p>
                      <p className="font-display text-[18px] font-extrabold leading-tight">{formatDate(r.date, { day: "numeric" })}</p>
                    </div>
                    <div className="min-w-0 flex-1">
                      <Link href={`/subscriptions/${r.subscriptionId}`} className="block truncate font-medium hover:text-primary">{r.subscription}</Link>
                      <p className="truncate text-[12.5px] text-muted">
                        {r.vendor} · {toNotice < 0 ? "notice period has passed" : toNotice === 0 ? "notice deadline is today" : `${toNotice} days left to cancel`}
                      </p>
                    </div>
                    <div className="text-right">
                      <Money amount={r.amount} currency={r.currency} className="font-medium" />
                      <div className="mt-0.5"><StatusBadge status={r.status} /></div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>

        {seeMoney && (
          <Panel>
            <PanelHeader title="Overdue invoices" description="Approved invoices past their due date with a balance remaining."
              actions={<Link href="/invoices?view=overdue" className="text-[13px] font-medium text-primary hover:underline">All invoices</Link>} />
            {d.overdue.length === 0 ? (
              <EmptyState title="Nothing overdue" body="Every approved invoice with a due date in the past has been paid." />
            ) : (
              <ul className="divide-y divide-line-soft">
                {d.overdue.map((i) => (
                  <li key={i.id} className="flex items-center gap-4 px-5 py-3">
                    <div className="min-w-0 flex-1">
                      <Link href={`/invoices/${i.id}`} className="block truncate font-medium hover:text-primary">{i.vendor}</Link>
                      <p className="text-[12.5px] text-muted"><Mono>{i.number}</Mono> · due {formatDate(i.dueDate)} · {daysBetween(i.dueDate!, today)} days late</p>
                    </div>
                    <Money amount={i.balance} currency={i.currency} className="font-medium text-danger-ink" />
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        )}
      </div>
    </>
  );
}
