import type { Metadata } from "next";
import Link from "next/link";
import { requirePageSession, can } from "@/lib/auth/guard";
import { listDocuments, DOCUMENT_FILTERS, type DocumentFilter } from "@/server/queries/documents";
import { isKnownCurrency } from "@/server/domain/common";
import { MAX_UPLOAD_BYTES } from "@/lib/files";
import { formatDate } from "@/lib/dates";
import { Panel, PageHeader, EmptyState, Mono } from "@/components/ui/primitives";
import { Table, Th, Td, Tr } from "@/components/ui/table";
import { StatusBadge } from "@/components/ui/status";
import { Money } from "@/components/ui/money";
import { FilterTabs, SearchBox } from "@/components/ui/filters";
import { UploadBox } from "./UploadBox";
import { AutoRefresh } from "./AutoRefresh";

export const metadata: Metadata = { title: "Documents" };

const LABELS: Record<DocumentFilter, string> = { review: "To review", linked: "Linked", rejected: "Rejected", all: "All" };

export default async function DocumentsPage({ searchParams }: { searchParams: Promise<{ q?: string; filter?: string }> }) {
  const s = await requirePageSession("invoice:read");
  const sp = await searchParams;
  const filter = (DOCUMENT_FILTERS as readonly string[]).includes(sp.filter ?? "") ? (sp.filter as DocumentFilter) : "review";
  const rows = await listDocuments(s.organizationId, { filter, q: sp.q });
  const reading = rows.some((r) => r.status === "uploaded" || r.status === "processing");

  return (
    <>
      {reading && <AutoRefresh />}
      <PageHeader title="Documents" description="Upload invoice files. Veltrix reads the details, and you confirm them before an invoice is created." />
      {can(s, "document:upload") && <div className="mb-6"><UploadBox maxMb={MAX_UPLOAD_BYTES / 1024 / 1024} /></div>}
      <Panel>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line-soft px-5 py-3">
          <FilterTabs base="/documents" current={filter} keep={{ q: sp.q }} items={DOCUMENT_FILTERS.map((k) => ({ key: k, label: LABELS[k] }))} />
          <SearchBox action="/documents" defaultValue={sp.q} placeholder="Search file, vendor or number" hidden={{ filter }} />
        </div>
        {rows.length === 0 ? (
          <EmptyState title={sp.q ? "No matching documents" : filter === "review" ? "Nothing to review" : filter === "all" ? "No documents yet" : `No ${LABELS[filter].toLowerCase()} documents`}
            body={filter === "review" ? "Uploaded files appear here until someone confirms or rejects them." : "Try another filter or search."} />
        ) : (
          <Table>
            <thead><tr><Th>File</Th><Th>Read as</Th><Th>Uploaded</Th><Th>Status</Th><Th align="right">Total</Th></tr></thead>
            <tbody>{rows.map((r) => (
              <Tr key={r.id}>
                <Td><Link href={`/documents/${r.id}`} className="block max-w-[18rem] truncate font-medium hover:text-primary" title={r.filename}>{r.filename}</Link></Td>
                <Td>{r.vendor ?? <span className="text-faint">—</span>}{(r.linkedNumber ?? r.invoiceNumber) && <p><Mono>{r.linkedNumber ?? r.invoiceNumber}</Mono></p>}</Td>
                <Td className="text-ink-2">{formatDate(r.createdAt.toISOString())}<p className="text-[12.5px] text-muted">{r.uploadedBy}</p></Td>
                <Td><StatusBadge status={r.status} /></Td>
                <Td align="right">
                  {!r.total ? <span className="text-faint">—</span>
                    : r.currency && isKnownCurrency(r.currency) ? <Money amount={r.total} currency={r.currency} />
                    : <span className="num">{r.total}</span>}
                </Td>
              </Tr>
            ))}</tbody>
          </Table>
        )}
      </Panel>
    </>
  );
}
