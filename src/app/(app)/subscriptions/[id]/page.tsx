import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePageSession, can } from "@/lib/auth/guard";
import { getSubscriptionDetail } from "@/server/queries/subscriptions";
import { listCurrencies, listReferenceOptions, listMemberOptions } from "@/server/queries/catalog";
import { listVendorOptions } from "@/server/domain/vendors";
import { listSubscriptionRenewals } from "@/server/queries/renewals";
import { updateSubscriptionAction, changePriceAction, changeTermsAction, lifecycleAction } from "@/server/actions/subscriptions";
import { isUuid } from "@/lib/security/validation";
import { formatDate, todayInTz } from "@/lib/dates";
import { cycleLabel } from "@/lib/format";
import { Panel, PanelHeader, PageHeader, EmptyState, Mono, Field, Input, Select, ButtonLink } from "@/components/ui/primitives";
import { Table, Th, Td, Tr } from "@/components/ui/table";
import { StatusBadge } from "@/components/ui/status";
import { Money } from "@/components/ui/money";
import { ActionForm, ConfirmAction } from "@/components/forms/ActionForm";
import { CurrencyOptions, TimezoneOptions } from "@/components/forms/options";
import { SubscriptionDetailsFields } from "../SubscriptionFields";
import { CycleFields } from "../CycleFields";
import type { LifecycleAction } from "@/server/domain/subscriptions";

export const metadata: Metadata = { title: "Subscription" };

const ACTIONS: Record<string, { type: LifecycleAction["type"]; label: string; danger?: boolean }[]> = {
  trial: [{ type: "activate", label: "Convert to paid" }, { type: "pause", label: "Pause" }, { type: "cancel", label: "Cancel", danger: true }],
  active: [{ type: "pause", label: "Pause" }, { type: "cancel", label: "Cancel", danger: true }],
  paused: [{ type: "resume", label: "Resume" }, { type: "cancel", label: "Cancel", danger: true }],
  cancelled: [{ type: "reactivate", label: "Reactivate" }, { type: "archive", label: "Archive" }],
  expired: [{ type: "reactivate", label: "Reactivate" }, { type: "archive", label: "Archive" }],
  archived: [{ type: "restore", label: "Restore" }],
};

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return <><dt className="text-muted">{label}</dt><dd className="min-w-0">{children}</dd></>;
}

export default async function SubscriptionPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePageSession("subscription:read");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const d = await getSubscriptionDetail(s.organizationId, id);
  if (!d) notFound();
  const sub = d.sub;
  const t = d.currentTerm;
  const p = d.currentPrice;
  const canWrite = can(s, "subscription:write");
  const editable = canWrite && !["archived", "cancelled"].includes(sub.status);
  const today = todayInTz(s.timezone);
  const [vendors, currencies, refs, members] = canWrite
    ? await Promise.all([listVendorOptions(s.organizationId, [sub.vendorId]), listCurrencies(), listReferenceOptions(s.organizationId), listMemberOptions(s.organizationId)])
    : [[], [], null, []];
  const seeMoney = can(s, "invoice:read");
  const upcoming = can(s, "renewal:read") ? await listSubscriptionRenewals(s.organizationId, sub.id, today) : [];

  return (
    <>
      <PageHeader title={sub.name}
        description={undefined}
        actions={<StatusBadge status={sub.status} />} />
      <p className="-mt-4 mb-6 text-[14px] text-muted">
        <Link href={`/vendors/${d.vendor.id}`} className="font-medium text-ink-2 hover:text-primary">{d.vendor.name}</Link>
        {sub.planName && <> · {sub.planName}</>}{sub.seats != null && <> · {sub.seats} seats</>}
      </p>

      <div className="grid gap-6 xl:grid-cols-[1fr_360px]">
        <div className="flex min-w-0 flex-col gap-6">
          <Panel>
            <PanelHeader title="Price history" description="Each change starts a new period. Past prices are never overwritten." />
            <Table>
              <thead><tr><Th>From</Th><Th>Until</Th><Th>Reason</Th><Th align="right">Amount</Th></tr></thead>
              <tbody>{d.prices.map((pr) => (
                <Tr key={pr.id}>
                  <Td>{formatDate(pr.effectiveFrom)}</Td>
                  <Td className="text-ink-2">{pr.effectiveTo ? (pr.effectiveTo < pr.effectiveFrom ? "Replaced before it started" : formatDate(pr.effectiveTo)) : <span className="font-medium text-success-ink">Current</span>}</Td>
                  <Td className="text-ink-2">{pr.changeReason ?? <span className="text-faint">—</span>}</Td>
                  <Td align="right"><Money amount={pr.amount} currency={pr.currencyCode} /></Td>
                </Tr>
              ))}</tbody>
            </Table>
            {editable && p && (
              <details className="border-t border-line-soft">
                <summary className="cursor-pointer px-5 py-3 text-[13.5px] font-medium text-primary">Record a price change</summary>
                <div className="px-5 pb-5">
                  <ActionForm action={changePriceAction.bind(null, sub.id)} submitLabel="Record price change" resetOnSuccess>
                    <div className="grid gap-4 sm:grid-cols-3">
                      <Field label="New amount" htmlFor="amount"><Input id="amount" name="amount" required inputMode="decimal" className="num" /></Field>
                      <Field label="Currency" htmlFor="pcurrency"><Select id="pcurrency" name="currency" defaultValue={p.currencyCode}><CurrencyOptions items={currencies} /></Select></Field>
                      <Field label="Takes effect" htmlFor="effectiveFrom"><Input id="effectiveFrom" name="effectiveFrom" type="date" required defaultValue={today} /></Field>
                      <Field label="Reason" htmlFor="reason" className="sm:col-span-3"><Input id="reason" name="reason" maxLength={500} placeholder="e.g. Added 5 seats" /></Field>
                    </div>
                  </ActionForm>
                </div>
              </details>
            )}
          </Panel>

          {seeMoney && (
            <Panel>
              <PanelHeader title="Invoices" actions={can(s, "invoice:write") && <ButtonLink href={`/invoices/new?vendor=${d.vendor.id}&subscription=${sub.id}`} variant="ghost">Add invoice</ButtonLink>} />
              {d.invoices.length === 0 ? <EmptyState title="No invoices linked" body="Invoices linked to this subscription will appear here." /> : (
                <Table>
                  <thead><tr><Th>Number</Th><Th>Date</Th><Th>Status</Th><Th align="right">Total</Th></tr></thead>
                  <tbody>{d.invoices.map((i) => (
                    <Tr key={i.id}>
                      <Td><Link href={`/invoices/${i.id}`} className="hover:text-primary"><Mono>{i.invoiceNumber}</Mono></Link></Td>
                      <Td className="text-ink-2">{formatDate(i.invoiceDate)}</Td>
                      <Td><StatusBadge status={i.status} /></Td>
                      <Td align="right"><Money amount={i.total} currency={i.currency} /></Td>
                    </Tr>
                  ))}</tbody>
                </Table>
              )}
            </Panel>
          )}

          {canWrite && refs && sub.status !== "archived" && (
            <Panel>
              <details>
                <summary className="cursor-pointer px-5 py-3.5 text-[15px] font-bold">Edit details</summary>
                <div className="border-t border-line-soft p-5">
                  <ActionForm action={updateSubscriptionAction.bind(null, sub.id)} submitLabel="Save changes">
                    <SubscriptionDetailsFields d={sub} vendors={vendors} refs={refs} members={members.map((m) => ({ id: m.id, name: m.name || m.email }))} />
                  </ActionForm>
                </div>
              </details>
            </Panel>
          )}
        </div>

        <aside className="flex flex-col gap-6">
          <Panel className="p-5">
            <p className="text-[13px] text-muted">Current price</p>
            <p className="mt-1 font-display text-[28px] font-extrabold tracking-[-0.03em]">{p ? <Money amount={p.amount} currency={p.currencyCode} /> : "—"}</p>
            <p className="text-[13px] text-muted">{t ? cycleLabel(t.billingCycle, t.intervalUnit, t.intervalCount) : ""}</p>
            <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 border-t border-line-soft pt-4 text-[13px]">
              <Fact label="Billing from">{t ? formatDate(t.anchorDate) : "—"}</Fact>
              <Fact label="Timezone">{t?.billingTimezone.replace(/_/g, " ") ?? "—"}</Fact>
              <Fact label="Notice">{t ? `${t.noticePeriodDays} days` : "—"}</Fact>
              <Fact label="Contract">{t?.contractStartDate || t?.contractEndDate ? `${formatDate(t?.contractStartDate)} – ${formatDate(t?.contractEndDate)}` : "—"}</Fact>
              <Fact label="Renewal">{sub.renewalMode === "manual_approval" ? "Needs approval" : "Automatic"}</Fact>
              <Fact label="Owner">{d.owner?.name ?? "—"}</Fact>
              <Fact label="Category">{d.category ?? "—"}</Fact>
              <Fact label="Department">{d.department ?? "—"}</Fact>
              {sub.trialEndDate && <Fact label="Trial ends">{formatDate(sub.trialEndDate)}</Fact>}
              {sub.resumeDate && <Fact label="Resumes">{formatDate(sub.resumeDate)}</Fact>}
              {sub.cancellationEffectiveDate && <Fact label="Ends">{formatDate(sub.cancellationEffectiveDate)}</Fact>}
            </dl>
          </Panel>

          {upcoming.length > 0 && (
            <Panel>
              <PanelHeader title="Next billing dates" description="Forecast from these terms, not invoices." />
              <ul className="divide-y divide-line-soft">
                {upcoming.map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-3 px-5 py-2.5 text-[13px]">
                    <div>
                      <Link href={`/renewals/${r.id}`} className="font-medium hover:text-primary">{formatDate(r.date)}</Link>
                      {r.status !== "renewed" && r.noticeDeadline !== r.date && <p className="text-muted">Cancel by {formatDate(r.noticeDeadline, { day: "numeric", month: "short" })}</p>}
                    </div>
                    <div className="text-right"><Money amount={r.amount} currency={r.currency} />{r.status !== "scheduled" && <div className="mt-0.5"><StatusBadge status={r.status} /></div>}</div>
                  </li>
                ))}
              </ul>
            </Panel>
          )}

          {canWrite && (
            <Panel className="p-5">
              <h2 className="text-[15px] font-bold">Status</h2>
              <div className="mt-3 flex flex-wrap gap-2">
                {(ACTIONS[sub.status] ?? []).map((a) => (
                  <ConfirmAction key={a.type} action={lifecycleAction.bind(null, sub.id, a.type)} label={a.label} danger={a.danger}
                    title={`${a.label}: ${sub.name}`}
                    body={a.type === "archive" ? "Archived subscriptions are hidden from lists. You can restore them later." : undefined}
                    reason={a.type === "cancel" ? { label: "Reason (optional)" } : undefined}>
                    {a.type === "cancel" && (
                      <Field label="Cancellation takes effect" htmlFor="effectiveDate" hint="Usually the end of the current paid period.">
                        <Input id="effectiveDate" name="effectiveDate" type="date" required defaultValue={today} />
                      </Field>
                    )}
                    {a.type === "pause" && (
                      <Field label="Resume on (optional)" htmlFor="resumeDate"><Input id="resumeDate" name="resumeDate" type="date" /></Field>
                    )}
                  </ConfirmAction>
                ))}
              </div>
            </Panel>
          )}

          {editable && t && (
            <Panel>
              <details>
                <summary className="cursor-pointer px-5 py-3.5 text-[15px] font-bold">Change billing terms</summary>
                <div className="border-t border-line-soft p-5">
                  <ActionForm action={changeTermsAction.bind(null, sub.id)} submitLabel="Record new terms">
                    <div className="grid gap-4">
                      <Field label="New terms take effect" htmlFor="teffectiveFrom"><Input id="teffectiveFrom" name="effectiveFrom" type="date" required /></Field>
                      <CycleFields cycle={t.billingCycle} unit={t.intervalUnit} count={t.intervalCount} />
                      <Field label="First billing date under new terms" htmlFor="tanchor"><Input id="tanchor" name="anchorDate" type="date" required /></Field>
                      <Field label="Billing timezone" htmlFor="ttz"><Select id="ttz" name="billingTimezone" defaultValue={t.billingTimezone}><TimezoneOptions /></Select></Field>
                      <Field label="Notice (days)" htmlFor="tnotice"><Input id="tnotice" name="noticePeriodDays" type="number" min={0} max={730} defaultValue={t.noticePeriodDays} /></Field>
                      <Field label="Contract start" htmlFor="tcs"><Input id="tcs" name="contractStartDate" type="date" defaultValue={t.contractStartDate ?? ""} /></Field>
                      <Field label="Contract end" htmlFor="tce"><Input id="tce" name="contractEndDate" type="date" defaultValue={t.contractEndDate ?? ""} /></Field>
                    </div>
                  </ActionForm>
                </div>
              </details>
            </Panel>
          )}
        </aside>
      </div>
    </>
  );
}
