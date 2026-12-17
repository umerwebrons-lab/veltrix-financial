import type { Metadata } from "next";
import Link from "next/link";
import { requirePageSession, can } from "@/lib/auth/guard";
import { listVendors } from "@/server/queries/vendors";
import { Panel, PageHeader, EmptyState, ButtonLink } from "@/components/ui/primitives";
import { Table, Th, Td, Tr } from "@/components/ui/table";
import { FilterTabs, SearchBox } from "@/components/ui/filters";

export const metadata: Metadata = { title: "Vendors" };

export default async function VendorsPage({ searchParams }: { searchParams: Promise<{ q?: string; status?: string }> }) {
  const s = await requirePageSession("vendor:read");
  const sp = await searchParams;
  const status = sp.status === "archived" ? "archived" : "active";
  const rows = await listVendors(s.organizationId, { q: sp.q, status });
  const canWrite = can(s, "vendor:write");

  return (
    <>
      <PageHeader title="Vendors" description="Everyone you pay. Each vendor's invoices, payments and subscriptions are linked here."
        actions={canWrite && <ButtonLink href="/vendors/new">Add vendor</ButtonLink>} />
      <Panel>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line-soft px-5 py-3">
          <FilterTabs base="/vendors" param="status" current={status} keep={{ q: sp.q }}
            items={[{ key: "active", label: "Active" }, { key: "archived", label: "Archived" }]} />
          <SearchBox action="/vendors" defaultValue={sp.q} placeholder="Search vendors or aliases" hidden={{ status }} />
        </div>
        {rows.length === 0 ? (
          <EmptyState title={sp.q ? "No vendors match" : status === "archived" ? "No archived vendors" : "No vendors yet"}
            body={sp.q ? "Try another name, or check the archived tab." : "Add the companies you pay so invoices and subscriptions can be linked to them."}
            action={canWrite && !sp.q && status === "active" ? <ButtonLink href="/vendors/new">Add vendor</ButtonLink> : undefined} />
        ) : (
          <Table>
            <thead><tr><Th>Vendor</Th><Th>Category</Th><Th>Currency</Th><Th align="right">Subscriptions</Th><Th align="right">Unpaid invoices</Th></tr></thead>
            <tbody>
              {rows.map((v) => (
                <Tr key={v.id}>
                  <Td>
                    <Link href={`/vendors/${v.id}`} className="font-medium text-ink hover:text-primary">{v.name}</Link>
                    {v.website && <p className="text-[12.5px] text-muted">{v.website.replace(/^https?:\/\//, "")}</p>}
                  </Td>
                  <Td className="text-ink-2">{v.category ?? <span className="text-faint">—</span>}</Td>
                  <Td className="font-mono text-[12.5px] text-ink-2">{v.defaultCurrency}</Td>
                  <Td align="right">{v.activeSubscriptions}</Td>
                  <Td align="right">{v.openInvoices || <span className="text-faint">0</span>}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
      </Panel>
    </>
  );
}
