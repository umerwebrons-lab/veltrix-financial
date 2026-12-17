import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePageSession, can } from "@/lib/auth/guard";
import { getVendorDetail } from "@/server/queries/vendors";
import { listCurrencies, listReferenceOptions } from "@/server/queries/catalog";
import { updateVendorAction, setVendorArchivedAction, addAliasAction, removeAliasAction } from "@/server/actions/vendors";
import { isUuid } from "@/lib/security/validation";
import { formatDate } from "@/lib/dates";
import { Panel, PanelHeader, PageHeader, EmptyState, ButtonLink, Mono, Input } from "@/components/ui/primitives";
import { Table, Th, Td, Tr } from "@/components/ui/table";
import { StatusBadge, Badge } from "@/components/ui/status";
import { Money } from "@/components/ui/money";
import { ActionForm, ConfirmAction } from "@/components/forms/ActionForm";
import { VendorFields } from "../VendorFields";

export const metadata: Metadata = { title: "Vendor" };

export default async function VendorPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePageSession("vendor:read");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const d = await getVendorDetail(s.organizationId, id);
  if (!d) notFound();
  const v = d.vendor;
  const canWrite = can(s, "vendor:write");
  const archived = v.status === "archived";
  const [currencies, refs] = canWrite ? await Promise.all([listCurrencies(), listReferenceOptions(s.organizationId)]) : [[], null];

  return (
    <>
      <PageHeader
        title={v.name}
        description={[v.website?.replace(/^https?:\/\//, ""), v.billingEmail].filter(Boolean).join("  ·  ") || undefined}
        actions={<>
          {archived && <Badge>Archived</Badge>}
          {can(s, "invoice:write") && !archived && <ButtonLink href={`/invoices/new?vendor=${v.id}`} variant="secondary">Add invoice</ButtonLink>}
          {can(s, "subscription:write") && !archived && <ButtonLink href={`/subscriptions/new?vendor=${v.id}`}>Add subscription</ButtonLink>}
        </>}
      />

      <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
        <div className="flex min-w-0 flex-col gap-6">
          <Panel>
            <PanelHeader title="Invoices" description="Most recent 25" actions={<ButtonLink href={`/invoices?vendor=${v.id}&filter=all`} variant="ghost">View all</ButtonLink>} />
            {d.invoices.length === 0 ? <EmptyState title="No invoices yet" body="Invoices from this vendor will appear here." /> : (
              <Table>
                <thead><tr><Th>Number</Th><Th>Date</Th><Th>Status</Th><Th align="right">Total</Th><Th align="right">Balance</Th></tr></thead>
                <tbody>{d.invoices.map((i) => (
                  <Tr key={i.id}>
                    <Td><Link href={`/invoices/${i.id}`} className="hover:text-primary"><Mono>{i.invoiceNumber}</Mono></Link></Td>
                    <Td className="text-ink-2">{formatDate(i.invoiceDate)}</Td>
                    <Td><StatusBadge status={i.status} /></Td>
                    <Td align="right"><Money amount={i.total} currency={i.currency} /></Td>
                    <Td align="right">{["open", "partially_paid", "disputed"].includes(i.status) ? <Money amount={i.balance} currency={i.currency} /> : <span className="text-faint">—</span>}</Td>
                  </Tr>
                ))}</tbody>
              </Table>
            )}
          </Panel>

          <Panel>
            <PanelHeader title="Subscriptions" />
            {d.subscriptions.length === 0 ? <EmptyState title="No subscriptions" body="Recurring services from this vendor will appear here." /> : (
              <ul className="divide-y divide-line-soft">
                {d.subscriptions.map((sub) => (
                  <li key={sub.id} className="flex items-center justify-between gap-3 px-5 py-3">
                    <Link href={`/subscriptions/${sub.id}`} className="font-medium hover:text-primary">{sub.name}{sub.planName && <span className="ml-2 text-[13px] font-normal text-muted">{sub.planName}</span>}</Link>
                    <StatusBadge status={sub.status} />
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          {canWrite && refs && (
            <Panel>
              <details>
                <summary className="cursor-pointer list-none px-5 py-3.5 text-[15px] font-bold marker:hidden">Edit vendor details</summary>
                <div className="border-t border-line-soft p-5">
                  <ActionForm action={updateVendorAction.bind(null, v.id)} submitLabel="Save changes">
                    <VendorFields v={v} currencies={currencies} categories={refs.categories} baseCurrency={s.baseCurrency} />
                  </ActionForm>
                </div>
              </details>
            </Panel>
          )}
        </div>

        <aside className="flex flex-col gap-6">
          <Panel className="p-5">
            <h2 className="text-[13px] font-medium text-muted">Unpaid balance</h2>
            {d.outstanding.length === 0 ? <p className="mt-1 font-display text-[22px] font-extrabold">Nothing owed</p> : d.outstanding.map((o) => (
              <p key={o.currency} className="mt-1 font-display text-[22px] font-extrabold tracking-[-0.02em]"><Money amount={o.amount} currency={o.currency} /></p>
            ))}
            <p className="mt-1 text-[12.5px] text-muted">Approved invoices, net of verified payments and approved credits.</p>
          </Panel>

          <Panel>
            <PanelHeader title="Names on invoices" description="Aliases used to recognise this vendor on uploaded invoices." />
            <ul className="divide-y divide-line-soft">
              {d.aliases.length === 0 && <li className="px-5 py-3 text-[13px] text-muted">No aliases.</li>}
              {d.aliases.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-2 px-5 py-2">
                  <span className="text-[13.5px]">{a.alias}</span>
                  {canWrite && <ConfirmAction action={removeAliasAction.bind(null, a.id)} label="Remove" variant="ghost" title={`Remove "${a.alias}"?`} danger />}
                </li>
              ))}
            </ul>
            {canWrite && (
              <div className="border-t border-line-soft p-4">
                <ActionForm action={addAliasAction.bind(null, v.id)} submitLabel="Add alias" variant="secondary" resetOnSuccess className="gap-2">
                  <Input name="alias" required maxLength={200} aria-label="New alias" placeholder="e.g. Acme Cloud EMEA" />
                </ActionForm>
              </div>
            )}
          </Panel>

          <Panel className="p-5 text-[13px]">
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
              <dt className="text-muted">Currency</dt><dd className="font-mono">{v.defaultCurrency}</dd>
              <dt className="text-muted">Country</dt><dd>{v.billingCountry ?? "—"}</dd>
              <dt className="text-muted">Tax ref.</dt><dd className="font-mono">{v.taxReference ?? "—"}</dd>
              <dt className="text-muted">Added</dt><dd>{formatDate(v.createdAt.toISOString())}</dd>
            </dl>
            {v.notes && <p className="mt-3 whitespace-pre-line border-t border-line-soft pt-3 text-ink-2">{v.notes}</p>}
            {canWrite && (
              <div className="mt-4 border-t border-line-soft pt-4">
                <ConfirmAction action={setVendorArchivedAction.bind(null, v.id, !archived)} label={archived ? "Restore vendor" : "Archive vendor"}
                  title={archived ? "Restore this vendor?" : "Archive this vendor?"}
                  body={archived ? undefined : "It disappears from pickers. History stays intact. Vendors with active subscriptions can't be archived."}
                  danger={!archived} />
              </div>
            )}
          </Panel>
        </aside>
      </div>
    </>
  );
}
