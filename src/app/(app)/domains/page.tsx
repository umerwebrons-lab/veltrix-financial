import type { Metadata } from "next";
import Link from "next/link";
import { can, requirePageSession } from "@/lib/auth/guard";
import { todayInTz } from "@/lib/dates";
import { ASSET_KIND_LABELS, EXPIRING_DAYS, tenureLabel } from "@/lib/web-assets";
import { ASSET_VIEWS, listWebAssets, type AssetView } from "@/server/queries/web-assets";
import { ButtonLink, EmptyState, Mono, PageHeader, Panel } from "@/components/ui/primitives";
import { FilterTabs, SearchBox } from "@/components/ui/filters";
import { Money } from "@/components/ui/money";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { ExportLinks } from "../reports/parts";
import { RowActions } from "./AssetActions";
import { AssetBadge, Expiry } from "./state";

export const metadata: Metadata = { title: "Domains and hosting" };
const LABELS: Record<AssetView, string> = { all: "All", domain: "Domains", hosting: "Hosting", soon: "Expiring soon", expired: "Expired" };

export default async function DomainsPage({ searchParams }: { searchParams: Promise<{ view?: string; q?: string }> }) {
  const s = await requirePageSession("subscription:read");
  const sp = await searchParams;
  const view = (ASSET_VIEWS as readonly string[]).includes(sp.view ?? "") ? (sp.view as AssetView) : "all";
  const today = todayInTz(s.timezone);
  const { rows, counts, year } = await listWebAssets(s.organizationId, today, { view, q: sp.q });
  const canWrite = can(s, "subscription:write");
  const add = <ButtonLink href={`/domains/new${view === "hosting" ? "?kind=hosting" : ""}`}>{view === "hosting" ? "Add hosting" : view === "domain" ? "Add domain" : "Add domain or hosting"}</ButtonLink>;

  return (
    <>
      <PageHeader title="Domains and hosting" description="What's running out, when, and what it costs to renew. Reminders go out before each date."
        actions={<>{can(s, "report:export") && counts.all > 0 && <ExportLinks report="domains" params={{ view, q: sp.q }} />}{canWrite && add}</>} />
      <Panel>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line-soft px-5 py-3">
          <FilterTabs base="/domains" param="view" current={view} keep={{ q: sp.q }} items={ASSET_VIEWS.map((k) => ({ key: k, label: LABELS[k], count: counts[k] }))} />
          <SearchBox action="/domains" defaultValue={sp.q} placeholder="Search name, provider or username" hidden={{ view }} />
        </div>
        {rows.length === 0 ? (
          sp.q ? <EmptyState title="Nothing matches" body="Try another name, provider or username." />
          : view === "soon" ? <EmptyState title="Nothing expires soon" body={`Domains and hosting plans show up here ${EXPIRING_DAYS} days before they run out.`} />
          : view === "expired" ? <EmptyState title="Nothing has expired" body="Entries move here when their date passes and nobody has marked them as renewed." />
          : <EmptyState title={view === "hosting" ? "No hosting plans yet" : view === "domain" ? "No domains yet" : "No domains or hosting yet"} body="Add each one with its provider, renewal cost and expiration date." action={canWrite ? add : undefined} />
        ) : (
          <>
            <ul className="divide-y divide-line-soft lg:hidden">
              {rows.map((a) => (
                <li key={a.id} className="px-5 py-3.5">
                  <div className="flex items-start justify-between gap-3">
                    <p className="min-w-0 text-[14px] font-medium break-words">{canWrite ? <Link href={`/domains/${a.id}`}>{a.name}</Link> : a.name}</p>
                    <Money amount={a.renewalCost} currency={a.currencyCode} className="shrink-0 text-[14px] font-medium" />
                  </div>
                  <div className="mt-1.5 flex items-start justify-between gap-3 text-[12.5px] text-muted">
                    <Expiry a={a} today={today} />
                    <AssetBadge a={a} today={today} />
                  </div>
                  <div className="mt-1.5 flex items-end justify-between gap-3 text-[12.5px] text-muted">
                    <p className="min-w-0">{a.provider}{a.accountUsername && <>, <Mono>{a.accountUsername}</Mono></>}<span className="block">{tenureLabel(a.termMonths)}, auto-renew {a.autoRenew ? "on" : "off"}</span></p>
                    {canWrite && <RowActions a={a} idPrefix="card" />}
                  </div>
                </li>
              ))}
            </ul>
            <div className="hidden lg:block">
              <Table>
                <thead><tr>
                  <Th>Name</Th><Th>Status</Th><Th>Auto-renew</Th><Th>Provider</Th><Th>Username</Th><Th align="right">Renewal cost</Th><Th>Tenure</Th><Th>Expiration or renewal</Th><Th>Comments</Th>
                  {canWrite && <Th align="right"><span className="sr-only">Actions</span></Th>}
                </tr></thead>
                <tbody>
                  {rows.map((a) => (
                    <Tr key={a.id}>
                      <Td className="min-w-[9.5rem]">
                        {canWrite ? <Link href={`/domains/${a.id}`} className="font-medium hover:text-primary">{a.name}</Link> : <span className="font-medium">{a.name}</span>}
                        {view === "domain" || view === "hosting" ? null : <p className="text-[12.5px] text-muted">{ASSET_KIND_LABELS[a.kind]}</p>}
                      </Td>
                      <Td><AssetBadge a={a} today={today} /></Td>
                      <Td className={a.autoRenew ? "text-ink-2" : "text-warning-ink"}>{a.autoRenew ? "Enabled" : "Disabled"}</Td>
                      <Td className="text-ink-2">{a.provider}</Td>
                      <Td className="whitespace-nowrap">{a.accountUsername ? <Mono>{a.accountUsername}</Mono> : <span className="text-faint">—</span>}</Td>
                      <Td align="right"><Money amount={a.renewalCost} currency={a.currencyCode} /></Td>
                      <Td className="whitespace-nowrap text-ink-2">{tenureLabel(a.termMonths)}</Td>
                      <Td className="whitespace-nowrap"><Expiry a={a} today={today} /></Td>
                      <Td className="max-w-[14rem] text-[12.5px] text-muted">{a.notes && <span className="line-clamp-2" title={a.notes}>{a.notes}</span>}</Td>
                      {canWrite && <Td align="right"><RowActions a={a} idPrefix="row" /></Td>}
                    </Tr>
                  ))}
                </tbody>
              </Table>
            </div>
            {year.length > 0 && (
              <p className="px-5 py-3 text-[13px] text-muted">Expected renewals in the next 12 months: {year.map((y, i) => <span key={y.currency} className="font-medium text-ink">{i > 0 && " + "}<Money amount={y.amount} currency={y.currency} /></span>)}</p>
            )}
          </>
        )}
      </Panel>
    </>
  );
}
