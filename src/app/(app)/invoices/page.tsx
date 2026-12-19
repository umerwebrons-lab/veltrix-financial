import type { Metadata } from "next";
import Link from "next/link";
import { requirePageSession, can } from "@/lib/auth/guard";
import { listInvoices, INVOICE_FILTERS, type InvoiceFilter } from "@/server/queries/invoices";
import { isUuid } from "@/lib/security/validation";
import { formatDate, todayInTz, daysBetween } from "@/lib/dates";
import { Panel, PageHeader, EmptyState, ButtonLink, Mono } from "@/components/ui/primitives";
import { Table, Th, Td, Tr } from "@/components/ui/table";
import { StatusBadge } from "@/components/ui/status";
import { Money } from "@/components/ui/money";
import { FilterTabs, SearchBox } from "@/components/ui/filters";

export const metadata: Metadata = { title: "Invoices" };

const LABELS: Record<InvoiceFilter, string> = { unpaid: "Unpaid", overdue: "Overdue", draft: "Drafts", paid: "Paid", disputed: "Disputed", void: "Void", all: "All" };

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<{ q?: string; filter?: string; vendor?: string }> }) {
  const s = await requirePageSession("invoice:read");
  const sp = await searchParams;
  const filter = (INVOICE_FILTERS as readonly string[]).includes(sp.filter ?? "") ? (sp.filter as InvoiceFilter) : s.invoicesArrivePaid ? "all" : "unpaid";
  const vendorId = isUuid(sp.vendor) ? sp.vendor : undefined;
  const today = todayInTz(s.timezone);
  const rows = await listInvoices(s.organizationId, today, { filter, q: sp.q, vendorId });
  const canWrite = can(s, "invoice:write");
  const showBalance = ["unpaid", "overdue", "disputed", "all"].includes(filter);

  return (
    <>
      <PageHeader title="Invoices" description={s.invoicesArrivePaid ? "Bills from vendors, recorded as paid when you confirm them." : "Bills received from vendors. An invoice is what you owe, not proof that it was paid."}
        actions={<>
          {can(s, "document:upload") && <ButtonLink href="/documents" variant="secondary">Upload files</ButtonLink>}
          {canWrite && <ButtonLink href="/invoices/new">Add invoice</ButtonLink>}
        </>} />
      <Panel>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line-soft px-5 py-3">
          <FilterTabs base="/invoices" current={filter} keep={{ q: sp.q, vendor: vendorId }} items={INVOICE_FILTERS.map((k) => ({ key: k, label: LABELS[k] }))} />
          <SearchBox action="/invoices" defaultValue={sp.q} placeholder="Search number or vendor" hidden={{ filter, vendor: vendorId }} />
        </div>
        {vendorId && rows[0] && (
          <p className="border-b border-line-soft px-5 py-2 text-[13px] text-muted">
            Showing invoices from <span className="font-medium text-ink">{rows[0].vendor}</span>. <Link href={`/invoices?filter=${filter}`} className="text-primary hover:underline">Show all vendors</Link>
          </p>
        )}
        {rows.length === 0 ? (
          <EmptyState title={filter === "overdue" ? "Nothing overdue" : filter === "all" ? "No invoices yet" : `No ${LABELS[filter].toLowerCase()} invoices`}
            body={filter === "unpaid" ? "Approved invoices that still have a balance appear here." : filter === "all" && !sp.q ? "Upload a file or add an invoice by hand." : "Try another filter or search."}
            action={canWrite && (filter === "unpaid" || filter === "all") && !sp.q ? <ButtonLink href="/invoices/new">Add invoice</ButtonLink> : undefined} />
        ) : (
          <Table>
            <thead><tr><Th>Number</Th><Th>Vendor</Th><Th>Invoice date</Th><Th>Due</Th><Th>Status</Th><Th align="right">Total</Th>{showBalance && <Th align="right">Balance</Th>}</tr></thead>
            <tbody>{rows.map((r) => {
              const payable = r.status === "open" || r.status === "partially_paid";
              const late = payable && r.dueDate && r.dueDate < today ? daysBetween(r.dueDate, today) : 0;
              return (
                <Tr key={r.id}>
                  <Td><Link href={`/invoices/${r.id}`} className="hover:text-primary"><Mono className="text-ink">{r.invoiceNumber}</Mono></Link></Td>
                  <Td>{r.vendor}{r.subscription && <p className="text-[12.5px] text-muted">{r.subscription}</p>}</Td>
                  <Td className="text-ink-2">{formatDate(r.invoiceDate)}</Td>
                  <Td className={late ? "font-medium text-danger-ink" : "text-ink-2"}>{formatDate(r.dueDate)}{late > 0 && <p className="text-[12px]">{late} {late === 1 ? "day" : "days"} late</p>}</Td>
                  <Td><StatusBadge status={late ? "overdue" : r.status} /></Td>
                  <Td align="right"><Money amount={r.total} currency={r.currency} /></Td>
                  {showBalance && <Td align="right">{payable || r.status === "disputed" ? <Money amount={r.balance} currency={r.currency} className="font-medium" /> : <span className="text-faint">—</span>}</Td>}
                </Tr>
              );
            })}</tbody>
          </Table>
        )}
      </Panel>
    </>
  );
}
