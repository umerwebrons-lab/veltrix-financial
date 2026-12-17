import type { Metadata } from "next";
import { requirePageSession } from "@/lib/auth/guard";
import { listCurrencies, listReferenceOptions, listMemberOptions } from "@/server/queries/catalog";
import { listVendorOptions } from "@/server/domain/vendors";
import { createSubscriptionAction } from "@/server/actions/subscriptions";
import { isUuid } from "@/lib/security/validation";
import { todayInTz } from "@/lib/dates";
import { Panel, PageHeader, ButtonLink, Field, Input, Select, EmptyState } from "@/components/ui/primitives";
import { ActionForm } from "@/components/forms/ActionForm";
import { CurrencyOptions, TimezoneOptions } from "@/components/forms/options";
import { SubscriptionDetailsFields } from "../SubscriptionFields";
import { CycleFields, StatusFields } from "../CycleFields";

export const metadata: Metadata = { title: "Add subscription" };

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <fieldset className="border-t border-line-soft pt-5 first:border-t-0 first:pt-0">
      <legend className="float-left mb-4 w-full">
        <span className="block text-[15px] font-bold">{title}</span>
        {hint && <span className="mt-0.5 block text-[13px] text-muted">{hint}</span>}
      </legend>
      <div className="clear-both">{children}</div>
    </fieldset>
  );
}

export default async function NewSubscriptionPage({ searchParams }: { searchParams: Promise<{ vendor?: string }> }) {
  const s = await requirePageSession("subscription:write");
  const sp = await searchParams;
  const [vendors, currencies, refs, members] = await Promise.all([
    listVendorOptions(s.organizationId), listCurrencies(), listReferenceOptions(s.organizationId), listMemberOptions(s.organizationId),
  ]);
  const preset = isUuid(sp.vendor) ? vendors.find((v) => v.id === sp.vendor) : undefined;
  const today = todayInTz(s.timezone);

  if (vendors.length === 0) {
    return (<><PageHeader title="Add subscription" />
      <Panel><EmptyState title="Add a vendor first" body="Every subscription belongs to a vendor." action={<ButtonLink href="/vendors/new">Add vendor</ButtonLink>} /></Panel></>);
  }

  return (
    <>
      <PageHeader title="Add subscription" description="Price and terms are versioned: later changes keep the history instead of overwriting it." />
      <Panel className="max-w-3xl p-6">
        <ActionForm action={createSubscriptionAction} submitLabel="Add subscription" pendingLabel="Adding…" className="gap-6"
          footer={<ButtonLink href="/subscriptions" variant="ghost">Cancel</ButtonLink>}>
          <Section title="What it is">
            <SubscriptionDetailsFields d={{ vendorId: preset?.id }} vendors={vendors} refs={refs} members={members.map((m) => ({ id: m.id, name: m.name || m.email }))} />
          </Section>
          <Section title="Price" hint="What you pay each billing period, before tax.">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Amount" htmlFor="amount">
                <Input id="amount" name="amount" required inputMode="decimal" pattern="[0-9]+([.,][0-9]+)?" placeholder="0.00" className="num" />
              </Field>
              <Field label="Currency" htmlFor="currency">
                <Select id="currency" name="currency" defaultValue={preset?.defaultCurrency ?? s.baseCurrency}><CurrencyOptions items={currencies} /></Select>
              </Field>
              <StatusFields />
            </div>
          </Section>
          <Section title="Billing terms" hint="Used to schedule renewals and reminders.">
            <div className="grid gap-4 sm:grid-cols-2">
              <CycleFields />
              <Field label="Next billing date" htmlFor="anchorDate">
                <Input id="anchorDate" name="anchorDate" type="date" required defaultValue={today} />
              </Field>
              <Field label="Billing timezone" htmlFor="billingTimezone" hint="The vendor's timezone for billing dates.">
                <Select id="billingTimezone" name="billingTimezone" defaultValue={s.timezone}><TimezoneOptions /></Select>
              </Field>
              <Field label="Cancellation notice (days)" htmlFor="noticePeriodDays" hint="How long before renewal you must cancel.">
                <Input id="noticePeriodDays" name="noticePeriodDays" type="number" min={0} max={730} defaultValue={0} />
              </Field>
              <div aria-hidden className="hidden sm:block" />
              <Field label="Contract start" htmlFor="contractStartDate"><Input id="contractStartDate" name="contractStartDate" type="date" /></Field>
              <Field label="Contract end" htmlFor="contractEndDate"><Input id="contractEndDate" name="contractEndDate" type="date" /></Field>
            </div>
          </Section>
        </ActionForm>
      </Panel>
    </>
  );
}
