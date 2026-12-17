import type { Metadata } from "next";
import Link from "next/link";
import { requirePageSession, can } from "@/lib/auth/guard";
import { listPayments, PAYMENT_FILTERS, type PaymentFilter } from "@/server/queries/payments";
import { formatDate } from "@/lib/dates";
import { METHOD_LABEL } from "@/lib/format";
import { toDecimal } from "@/lib/money";
import { Panel, PageHeader, EmptyState, ButtonLink, Mono } from "@/components/ui/primitives";
import { Table, Th, Td, Tr } from "@/components/ui/table";
import { StatusBadge } from "@/components/ui/status";
import { Money } from "@/components/ui/money";
import { FilterTabs, SearchBox } from "@/components/ui/filters";

export const metadata: Metadata = { title: "Payments" };
const LABELS: Record<PaymentFilter, string> = { pending: "Pending verification", verified: "Verified", failed: "Failed", reversed: "Reversed", all: "All" };

export default async function PaymentsPage({ searchParams }: { searchParams: Promise<{ q?: string; filter?: string }> }) {
  const s = await requirePageSession("payment:read");
  const sp = await searchParams;
  const filter = (PAYMENT_FILTERS as readonly string[]).includes(sp.filter ?? "") ? (sp.filter as PaymentFilter) : "all";
  const rows = await listPayments(s.organizationId, { filter, q: sp.q });
  const canWrite = can(s, "payment:write");

  return (
    <>
      <PageHeader title="Payments" description="Money that has left your accounts. Payments count only after they're verified."
        actions={canWrite && <ButtonLink href="/payments/new">Record payment</ButtonLink>} />
      <Panel>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line-soft px-5 py-3">
          <FilterTabs base="/payments" current={filter} keep={{ q: sp.q }} items={(["all", "pending", "verified", "failed", "reversed"] as const).map((k) => ({ key: k, label: LABELS[k] }))} />
          <SearchBox action="/payments" defaultValue={sp.q} placeholder="Search reference or vendor" hidden={{ filter }} />
        </div>
        {rows.length === 0 ? (
          <EmptyState title={filter === "pending" ? "Nothing waiting for verification" : "No payments here"} body="Recorded payments appear here."
            action={canWrite && filter === "all" && !sp.q ? <ButtonLink href="/payments/new">Record payment</ButtonLink> : undefined} />
        ) : (
          <Table>
            <thead><tr><Th>Date</Th><Th>Vendor</Th><Th>Method</Th><Th>Status</Th><Th align="right">Unallocated</Th><Th align="right">Amount</Th></tr></thead>
            <tbody>{rows.map((r) => {
              const unalloc = toDecimal(r.amount).minus(r.allocated);
              return (
                <Tr key={r.id}>
                  <Td><Link href={`/payments/${r.id}`} className="font-medium hover:text-primary">{formatDate(r.paymentDate)}</Link>{r.reference && <p><Mono>{r.reference}</Mono></p>}</Td>
                  <Td>{r.vendor}</Td>
                  <Td className="text-ink-2">{METHOD_LABEL[r.method] ?? r.method}</Td>
                  <Td><StatusBadge status={r.status} /></Td>
                  <Td align="right">{["pending", "verified"].includes(r.status) && unalloc.gt(0) ? <Money amount={unalloc.toString()} currency={r.currency} /> : <span className="text-faint">—</span>}</Td>
                  <Td align="right"><Money amount={r.amount} currency={r.currency} className="font-medium" /></Td>
                </Tr>
              );
            })}</tbody>
          </Table>
        )}
      </Panel>
    </>
  );
}
