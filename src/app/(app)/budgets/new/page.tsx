import type { Metadata } from "next";
import { requirePageSession } from "@/lib/auth/guard";
import { formatDate, todayInTz } from "@/lib/dates";
import { listMemberOptions, listReferenceOptions } from "@/server/queries/catalog";
import { listSubscriptions } from "@/server/queries/subscriptions";
import { listVendors } from "@/server/queries/vendors";
import { createBudgetAction } from "@/server/actions/analytics";
import { ActionForm } from "@/components/forms/ActionForm";
import { Options } from "@/components/forms/options";
import { ButtonLink, Field, Input, PageHeader, Panel, Select } from "@/components/ui/primitives";
import { EVERY } from "../parts";

export const metadata: Metadata = { title: "Add budget" };

export default async function NewBudgetPage() {
  const s = await requirePageSession("budget:write");
  const [refs, vendors, subs, members] = await Promise.all([
    listReferenceOptions(s.organizationId), listVendors(s.organizationId, { status: "active" }), listSubscriptions(s.organizationId, {}), listMemberOptions(s.organizationId),
  ]);
  const year = Number(todayInTz(s.timezone).slice(0, 4));
  const group = (label: string, scope: string, items: { id: string; name: string }[]) => items.length > 0 && <optgroup label={label}><Options items={items.map((i) => ({ id: `${scope}:${i.id}`, name: i.name }))} /></optgroup>;
  return (
    <>
      <PageHeader title="Add budget" />
      <Panel className="max-w-3xl p-6">
        <ActionForm action={createBudgetAction} submitLabel="Add budget" pendingLabel="Adding…" footer={<ButtonLink href="/budgets" variant="ghost">Cancel</ButtonLink>}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Budget name" htmlFor="name" className="sm:col-span-2"><Input id="name" name="name" required maxLength={120} placeholder="Software" autoComplete="off" /></Field>
            <Field label="What it covers" htmlFor="scope" className="sm:col-span-2" hint="Departments come from subscriptions. Categories come from invoices, then subscriptions, then the vendor.">
              <Select id="scope" name="scope" defaultValue="organization">
                <option value="organization">The whole organization</option>
                {group("Categories", "category", refs.categories)}
                {group("Departments", "department", refs.departments)}
                {group("Vendors", "vendor", vendors.map((v) => ({ id: v.id, name: v.name })))}
                {group("Subscriptions", "subscription", subs.map((x) => ({ id: x.id, name: x.name })))}
              </Select>
            </Field>
            <Field label={`Limit per period (${s.baseCurrency})`} htmlFor="amount"><Input id="amount" name="amount" required inputMode="decimal" className="num" placeholder="0.00" autoComplete="off" /></Field>
            <Field label="Repeats" htmlFor="periodType"><Select id="periodType" name="periodType" defaultValue="monthly">{Object.entries(EVERY).map(([k, label]) => <option key={k} value={k}>{label}</option>)}</Select></Field>
            <Field label="Starts" htmlFor="startMonth" hint="Payments since then count right away. A fiscal year can start in any month.">
              <div className="flex gap-2">
                <Select id="startMonth" name="startMonth" defaultValue="01">{Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, "0")).map((m) => <option key={m} value={m}>{formatDate(`2026-${m}-01`, { month: "long" })}</option>)}</Select>
                <Select name="startYear" aria-label="Start year" defaultValue={year} className="w-28">{[year - 2, year - 1, year, year + 1].map((y) => <option key={y} value={y}>{y}</option>)}</Select>
              </div>
            </Field>
            <Field label="Responsible person" htmlFor="ownerId" hint="Gets a message when it's likely to go over."><Select id="ownerId" name="ownerId" defaultValue=""><Options items={members} placeholder="No one in particular" /></Select></Field>
          </div>
        </ActionForm>
      </Panel>
    </>
  );
}
