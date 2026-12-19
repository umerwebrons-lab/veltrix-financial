import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePageSession, can } from "@/lib/auth/guard";
import { getRenewalDetail } from "@/server/queries/renewals";
import { decideRenewalAction } from "@/server/actions/renewals";
import { isUuid } from "@/lib/security/validation";
import { addDaysIso, daysBetween, formatDate, todayInTz } from "@/lib/dates";
import { cycleLabel } from "@/lib/format";
import { formatMoney, toDecimal } from "@/lib/money";
import { cn } from "@/lib/utils";
import { Panel, PanelHeader, PageHeader, Mono, Field, Input } from "@/components/ui/primitives";
import { Badge, StatusBadge } from "@/components/ui/status";
import { Money } from "@/components/ui/money";
import { ConfirmAction } from "@/components/forms/ActionForm";
import { deadlineLabel } from "../deadline";

export const metadata: Metadata = { title: "Renewal" };

const DECISION: Record<string, string> = { renew: "confirmed the renewal", renegotiate: "confirmed it at a new price", defer: "put the decision off", cancel: "decided not to renew" };
const REMINDER = (kind: string) => {
  const [what, when] = kind.split("_") as [string, string];
  if (what === "defer") return "Put-off decision";
  const n = parseInt(when, 10);
  return `${n} ${n === 1 ? "day" : "days"} before ${what === "notice" ? "the last day to cancel" : "billing"}`;
};

/** Today → last day to cancel → billing date, to scale: how much room is left to act. */
function Runway({ today, deadline, date, billed }: { today: string; deadline: string; date: string; billed: boolean }) {
  const total = daysBetween(today, date), left = daysBetween(today, deadline);
  const pct = Math.min(100, Math.max(0, (left / total) * 100));
  return (
    <div className="px-5 pt-6 pb-5">
      <div className="relative h-2.5" aria-hidden>
        <div className="absolute inset-0 rounded-full bg-wash" />
        {left > 0 && <div className="absolute inset-y-0 left-0 rounded-l-full bg-primary" style={{ width: `${pct}%` }} />}
        <div className="hatch-forecast absolute inset-y-0 right-0 rounded-r-full" style={{ left: `${pct}%` }} />
        {left > 0 && left < total && <div className="absolute -top-1 h-4.5 w-0.5 bg-ink" style={{ left: `${pct}%` }} />}
      </div>
      <dl className="mt-4 grid gap-4 sm:grid-cols-3">
        <div><dt className="text-[13px] text-muted">Today</dt><dd className="mt-0.5 font-medium">{formatDate(today)}</dd></div>
        <div className="sm:text-center">
          <dt className="text-[13px] text-muted">Last day to cancel</dt>
          <dd className="mt-0.5 font-medium">{formatDate(deadline)}</dd>
          {!billed && <dd className={cn("text-[12.5px]", deadlineLabel(today, deadline).tone)}>{deadlineLabel(today, deadline).text}</dd>}
        </div>
        <div className="sm:text-right">
          <dt className="text-[13px] text-muted">Bills on</dt><dd className="mt-0.5 font-medium">{formatDate(date)}</dd>
          <dd className="text-[12.5px] text-muted">{total === 0 ? "today" : total === 1 ? "tomorrow" : `in ${total} days`}</dd>
        </div>
      </dl>
    </div>
  );
}

export default async function RenewalPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePageSession("renewal:read");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const d = await getRenewalDetail(s.organizationId, id);
  if (!d) notFound();
  const { o, sub, term } = d;
  const today = todayInTz(term.billingTimezone);
  const past = o.scheduledDate < today;
  const live = ["active", "trial"].includes(sub.status) && !o.linkedInvoiceId;
  const open = live && ["scheduled", "awaiting_approval"].includes(o.status);
  const canDecide = can(s, "renewal:decide");
  const money = formatMoney(o.expectedAmount, o.currencyCode);
  const date = formatDate(o.scheduledDate);
  const earlier = d.prices.filter((p) => p.effectiveTo && p.effectiveTo >= addDaysIso(o.scheduledDate, -31) && p.effectiveTo < o.scheduledDate && p.currencyCode === o.currencyCode);
  // Compare with a price that was really charged, or else with the one this renewal was first planned at.
  const charged = earlier.find((p) => p.effectiveFrom <= p.effectiveTo!);
  const before = charged ?? earlier[0];
  const change = before ? toDecimal(o.expectedAmount).minus(before.amount) : null;
  const seeInvoices = can(s, "invoice:read");
  const deferred = open && d.decisions[0]?.decision === "defer" ? d.decisions[0] : null;

  return (
    <>
      <PageHeader title={`${sub.name} renewal`} actions={
        d.invoice ? <Badge tone="paid">{d.invoice.status === "paid" ? "Paid" : "Invoiced"}</Badge> : o.status === "renewed" ? <Badge tone="paid">Confirmed</Badge> : past && o.status === "scheduled" ? <Badge tone="warning">Invoice expected</Badge> : <StatusBadge status={o.status} />
      } />
      <p className="-mt-4 mb-6 text-[14px] text-muted">
        <Link href={`/vendors/${d.vendor.id}`} className="font-medium text-ink-2 hover:text-primary">{d.vendor.name}</Link>, billed {cycleLabel(term.billingCycle, term.intervalUnit, term.intervalCount)}
      </p>

      <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
        <div className="flex min-w-0 flex-col gap-6">
          <Panel>
            {!past && !["cancelled", "skipped"].includes(o.status) ? <Runway today={today} deadline={o.noticeDeadline} date={o.scheduledDate} billed={!!o.linkedInvoiceId} /> : (
              <p className="px-5 py-5 text-[14px]">{past ? `The billing date was ${date}.` : `This was planned for ${date}.`}</p>
            )}
            <div className="border-t border-line-soft px-5 py-5">
              {d.invoice ? (
                <p className="text-[14px]">The vendor billed this renewal: {seeInvoices
                  ? <><Link href={`/invoices/${d.invoice.id}`} className="text-primary hover:underline"><Mono className="text-primary">{d.invoice.number}</Mono></Link> for <Money amount={d.invoice.total} currency={d.invoice.currency!} className="font-medium" />, including any tax{d.invoice.status === "paid" ? ". It's paid." : "."}</>
                  : "an invoice has been approved."}</p>
              ) : open && canDecide ? (
                <>
                  <h2 className="text-[15px] font-bold">{o.status === "awaiting_approval" ? "This renewal needs a decision" : "Decide now, or let it renew"}</h2>
                  <p className="mt-1 max-w-xl text-[13.5px] text-muted">
                    {sub.renewalMode === "manual_approval" ? "Veltrix can't stop the vendor from billing. " : "Without a decision it renews by itself. "}
                    If you decide not to renew, you still have to cancel with {d.vendor.name}.
                  </p>
                  {deferred && <p className="mt-2 text-[13.5px] text-ink-2">{deferred.by} put this off until {formatDate(deferred.deferToDate)}.</p>}
                  <div className="mt-4 flex flex-wrap gap-2">
                    <ConfirmAction action={decideRenewalAction.bind(null, o.id, "renew")} label="Confirm renewal" variant="primary" title={`Renew at ${money}?`}
                      body={`Expected on ${date}. The amount counts as a forecast until the invoice arrives.`} reason={{ label: "Note (optional)" }} />
                    {!past && <>
                      <ConfirmAction action={decideRenewalAction.bind(null, o.id, "renegotiate")} label="Renew at a new price" confirmLabel="Confirm new price" title="What price was agreed?"
                        body={`It applies from ${date} on and is added to the price history.`} reason={{ label: "Note (optional)", placeholder: "e.g. Removed 2 seats" }}>
                        <Field label={`New price (${o.currencyCode})`} htmlFor="newAmount"><Input id="newAmount" name="newAmount" required inputMode="decimal" className="num" /></Field>
                      </ConfirmAction>
                      {daysBetween(today, o.scheduledDate) > 1 && (
                        <ConfirmAction action={decideRenewalAction.bind(null, o.id, "defer")} label="Remind me later" confirmLabel="Set reminder" title="When should we ask again?">
                          <Field label="Remind me on" htmlFor="deferToDate" hint={`The last day to cancel is ${formatDate(o.noticeDeadline)}.`}>
                            <Input id="deferToDate" name="deferToDate" type="date" required min={addDaysIso(today, 1)} max={addDaysIso(o.scheduledDate, -1)} />
                          </Field>
                        </ConfirmAction>
                      )}
                      <ConfirmAction action={decideRenewalAction.bind(null, o.id, "cancel")} label="Don't renew" variant="ghost" danger title={`Don't renew ${sub.name}?`}
                        body={`The subscription ends on ${formatDate(addDaysIso(o.scheduledDate, -1))} in Veltrix. Cancel with ${d.vendor.name} by ${formatDate(o.noticeDeadline)}: Veltrix doesn't do this for you.`} reason={{ label: "Reason (optional)" }} />
                    </>}
                  </div>
                </>
              ) : live && o.status === "renewed" && !past ? (
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <p className="max-w-lg text-[14px]">Confirmed. It stays a forecast until {d.vendor.name}&apos;s invoice is approved.</p>
                  {canDecide && <ConfirmAction action={decideRenewalAction.bind(null, o.id, "cancel")} label="Don't renew after all" danger title={`Don't renew ${sub.name}?`}
                    body={`Cancel with ${d.vendor.name} by ${formatDate(o.noticeDeadline)}: Veltrix doesn't do this for you.`} reason={{ label: "Reason (optional)" }} />}
                </div>
              ) : live && past ? (
                <p className="text-[14px]">No approved invoice matches this date yet. {s.invoicesArrivePaid ? "Once you've paid, upload the invoice and it's linked here." : "When you approve one for this subscription, it's linked here."}</p>
              ) : open ? (
                <p className="text-[14px] text-muted">An approver, supervisor or admin can decide this renewal.</p>
              ) : (
                <p className="text-[14px]">{o.status === "cancelled" ? "This won't renew." : "This billing date isn't expected any more."} {o.status === "cancelled" && !past && o.noticeDeadline >= today && `Make sure it's cancelled with ${d.vendor.name} by ${formatDate(o.noticeDeadline)}.`}</p>
              )}
            </div>
          </Panel>

          <Panel>
            <PanelHeader title="History" />
            {d.decisions.length + d.reminders.length === 0 ? <p className="px-5 py-5 text-[13.5px] text-muted">No decisions or reminders yet.</p> : (
              <ul className="divide-y divide-line-soft">
                {[
                  ...d.decisions.map((x) => ({ at: x.createdAt, key: x.id, node: <><span className="font-medium">{x.by}</span> {DECISION[x.decision]}{x.newAmount && <>, <Money amount={x.newAmount} currency={o.currencyCode} /></>}{x.deferToDate && <> until {formatDate(x.deferToDate)}</>}{x.notes && <p className="text-muted">{x.notes}</p>}</> })),
                  ...d.reminders.map((x) => ({ at: x.sentAt, key: x.kind, node: <>Reminder sent to {x.people} {x.people === 1 ? "person" : "people"}<p className="text-muted">{REMINDER(x.kind)}</p></> })),
                ].sort((a, b) => b.at.getTime() - a.at.getTime()).map((e) => (
                  <li key={e.key} className="flex gap-4 px-5 py-3 text-[13.5px]"><span className="w-24 shrink-0 text-muted">{formatDate(todayInTz(s.timezone, e.at))}</span><div>{e.node}</div></li>
                ))}
              </ul>
            )}
          </Panel>
        </div>

        <aside className="flex flex-col gap-6">
          <Panel className="p-5">
            <p className="text-[13px] text-muted">Expected amount</p>
            <p className="mt-1 font-display text-[28px] font-extrabold tracking-[-0.03em]"><Money amount={o.expectedAmount} currency={o.currencyCode} /></p>
            <p className="text-[13px] text-muted">
              {change && !change.isZero() ? `${formatMoney(change.abs(), o.currencyCode)} ${change.gt(0) ? "more" : "less"} than ${charged ? `before ${formatDate(addDaysIso(charged.effectiveTo!, 1))}` : "first planned"}` : "From the subscription's price. Tax may be added."}
            </p>
            <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 border-t border-line-soft pt-4 text-[13px]">
              <dt className="text-muted">Covers</dt><dd>{formatDate(o.periodStart)} – {formatDate(o.periodEnd)}</dd>
              <dt className="text-muted">Notice</dt><dd>{term.noticePeriodDays} {term.noticePeriodDays === 1 ? "day" : "days"}</dd>
              {sub.seats != null && <><dt className="text-muted">Seats</dt><dd>{sub.seats}</dd></>}
              <dt className="text-muted">Owner</dt><dd>{d.owner ?? "—"}</dd>
              <dt className="text-muted">Subscription</dt><dd><Link href={`/subscriptions/${sub.id}`} className="text-primary hover:underline">{sub.name}</Link></dd>
            </dl>
          </Panel>
          {seeInvoices && d.recentInvoices.length > 0 && (
            <Panel>
              <PanelHeader title="Recent invoices" />
              <ul className="divide-y divide-line-soft">
                {d.recentInvoices.map((i) => (
                  <li key={i.id} className="flex items-center justify-between gap-3 px-5 py-3 text-[13px]">
                    <div className="min-w-0"><Link href={`/invoices/${i.id}`} className="hover:text-primary"><Mono>{i.number}</Mono></Link><p className="text-muted">{formatDate(i.date)}</p></div>
                    <div className="text-right"><Money amount={i.total} currency={i.currency} className="font-medium" /><p className="text-muted"><Money amount={i.subtotal} currency={i.currency} /> before tax</p></div>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </aside>
      </div>
    </>
  );
}
