import type { Metadata } from "next";
import { requirePageSession, can } from "@/lib/auth/guard";
import { getOrganizationSettings } from "@/server/domain/settings";
import { listReference, REFERENCE_KINDS, type ReferenceKind } from "@/server/domain/reference";
import { listCurrencies } from "@/server/queries/catalog";
import { updateSettingsAction, createReferenceAction, renameReferenceAction, archiveReferenceAction } from "@/server/actions/admin";
import { actorFromSession } from "@/lib/auth/actor";
import { Panel, PanelHeader, PageHeader, Field, Input, Select } from "@/components/ui/primitives";
import { ActionForm, ConfirmAction } from "@/components/forms/ActionForm";
import { CurrencyOptions, TimezoneOptions } from "@/components/forms/options";

export const metadata: Metadata = { title: "Settings" };

const LISTS: { kind: ReferenceKind; title: string; description: string }[] = [
  { kind: "category", title: "Categories", description: "How spend is grouped in reports." },
  { kind: "department", title: "Departments", description: "Who uses each subscription." },
  { kind: "cost_center", title: "Cost centers", description: "For accounting allocation." },
  { kind: "brand", title: "Brands", description: "For organizations running several brands." },
];

export default async function SettingsPage() {
  const s = await requirePageSession("settings:read");
  const [org, currencies, ...lists] = await Promise.all([
    getOrganizationSettings(actorFromSession(s)), listCurrencies(), ...LISTS.map((l) => listReference(s.organizationId, l.kind, { includeArchived: true })),
  ]);
  const canEdit = can(s, "settings:write");
  const canLists = can(s, "vendor:write");

  return (
    <>
      <PageHeader title="Settings" />
      <div className="flex flex-col gap-6">
        <Panel className="max-w-3xl">
          <PanelHeader title="Organization" description={canEdit ? undefined : "Only super admins can change these."} />
          <div className="p-5">
            <ActionForm action={updateSettingsAction} submitLabel="Save settings">
              <fieldset disabled={!canEdit} className="grid gap-4 sm:grid-cols-2">
                <Field label="Organization name" htmlFor="name" className="sm:col-span-2"><Input id="name" name="name" required maxLength={120} defaultValue={org.name} /></Field>
                <Field label="Base currency" htmlFor="baseCurrency" hint={org.baseCurrencyLocked ? "Locked: financial records already exist in this currency." : "Totals on the dashboard are shown in this currency."}>
                  <Select id="baseCurrency" name="baseCurrency" defaultValue={org.baseCurrency} disabled={!canEdit || org.baseCurrencyLocked}><CurrencyOptions items={currencies} /></Select>
                  {org.baseCurrencyLocked && <input type="hidden" name="baseCurrency" value={org.baseCurrency} />}
                </Field>
                <Field label="Timezone" htmlFor="timezone" hint="Decides what “today” and “overdue” mean."><Select id="timezone" name="timezone" defaultValue={org.timezone}><TimezoneOptions /></Select></Field>
                <label className="flex items-start gap-3 sm:col-span-2">
                  <input type="checkbox" name="invoicesArrivePaid" defaultChecked={org.invoicesArrivePaid} className="mt-0.5 size-4 accent-primary" />
                  <span className="text-[13.5px]"><span className="font-medium">Invoices are already paid when they&apos;re added</span><span className="block text-muted">Confirming an invoice also records its payment, so it never shows as due. Turn this off to track unpaid bills and verify each payment separately.</span></span>
                </label>
                <label className="flex items-start gap-3 sm:col-span-2">
                  <input type="checkbox" name="requireMfa" defaultChecked={org.requireMfa} className="mt-0.5 size-4 accent-primary" />
                  <span className="text-[13.5px]"><span className="font-medium">Require two-step sign-in for everyone</span><span className="block text-muted">Strongly recommended for financial data.</span></span>
                </label>
              </fieldset>
            </ActionForm>
          </div>
        </Panel>

        <div className="grid gap-6 lg:grid-cols-2">
          {LISTS.map((l, idx) => {
            const rows = lists[idx]!;
            return (
              <Panel key={l.kind}>
                <PanelHeader title={l.title} description={l.description} />
                <ul className="divide-y divide-line-soft">
                  {rows.length === 0 && <li className="px-5 py-3 text-[13px] text-muted">None yet.</li>}
                  {rows.map((r) => (
                    <li key={r.id} className={`flex flex-wrap items-center justify-between gap-2 px-5 py-2 ${r.archivedAt ? "opacity-60" : ""}`}>
                      {canLists && !r.archivedAt ? (
                        <ActionForm action={renameReferenceAction.bind(null, l.kind, r.id)} submitLabel="Rename" variant="ghost" className="flex-1 flex-row items-center gap-1" submitClassName="h-8 px-2">
                          <Input name="name" defaultValue={r.name} required maxLength={120} aria-label={`${REFERENCE_KINDS[l.kind].label} name`} className="h-8" />
                        </ActionForm>
                      ) : <span className="text-[13.5px]">{r.name}{r.archivedAt && " (archived)"}</span>}
                      {canLists && <ConfirmAction action={archiveReferenceAction.bind(null, l.kind, r.id, !r.archivedAt)} label={r.archivedAt ? "Restore" : "Archive"} variant="ghost"
                        title={r.archivedAt ? `Restore "${r.name}"?` : `Archive "${r.name}"?`} body={r.archivedAt ? undefined : "Existing records keep it; it's hidden from new forms."} />}
                    </li>
                  ))}
                </ul>
                {canLists && (
                  <div className="border-t border-line-soft p-4">
                    <ActionForm action={createReferenceAction.bind(null, l.kind)} submitLabel="Add" variant="secondary" resetOnSuccess className="flex-row items-start gap-2">
                      <Input name="name" required maxLength={120} placeholder={`New ${REFERENCE_KINDS[l.kind].label.toLowerCase()}`} aria-label={`New ${REFERENCE_KINDS[l.kind].label.toLowerCase()}`} />
                    </ActionForm>
                  </div>
                )}
              </Panel>
            );
          })}
        </div>
      </div>
    </>
  );
}
