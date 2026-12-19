import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePageSession, can } from "@/lib/auth/guard";
import { getDocumentReview } from "@/server/queries/documents";
import { listCurrencies, listReferenceOptions } from "@/server/queries/catalog";
import { listSubscriptionOptions } from "@/server/queries/subscriptions";
import { listVendorOptions } from "@/server/domain/vendors";
import { isStale } from "@/server/domain/documents";
import {
  createFromDocumentAction, rejectDocumentAction, reopenDocumentAction, reprocessDocumentAction, attachDocumentAction,
} from "@/server/actions/documents";
import { CONFIDENT, REQUIRED_FIELDS, reviewRemarks, type Extraction, type FieldName } from "@/server/extraction/rules";
import { isUuid } from "@/lib/security/validation";
import { formatDate, todayInTz } from "@/lib/dates";
import { toDecimal } from "@/lib/money";
import { Panel, PageHeader, ButtonLink } from "@/components/ui/primitives";
import { StatusBadge } from "@/components/ui/status";
import { ActionForm, ConfirmAction } from "@/components/forms/ActionForm";
import { InvoiceForm } from "../../invoices/InvoiceForm";
import { AutoRefresh } from "../AutoRefresh";
import { DocumentPreview } from "./DocumentPreview";

export const metadata: Metadata = { title: "Review document" };

const STAGE_TEXT: Record<string, string> = { text: "the PDF's text", ocr: "local text recognition (OCR)", ai_light: "AI", ai_advanced: "AI (stronger model)" };
const INPUT_FOR: Partial<Record<FieldName, string>> = {
  vendor: "vendorId", invoiceNumber: "invoiceNumber", invoiceDate: "invoiceDate", dueDate: "dueDate",
  currency: "currency", totalAmount: "totalAmount", taxAmount: "taxAmount",
};

/** Why each form field needs a look, keyed by input name. Fields read with confidence get no message. */
function reviewWarnings(ex: Extraction | null): Record<string, string> {
  if (!ex) return {};
  const out: Record<string, string> = {};
  for (const [field, input] of Object.entries(INPUT_FOR) as [FieldName, string][]) {
    const f = ex.fields[field];
    if (field === "vendor" && !ex.vendorId) {
      out[input] = f.value ? `The document seems to be from “${f.value}”, which isn't a vendor here yet.` : "Couldn't find the vendor on the document.";
    } else if (f.value == null) {
      if (REQUIRED_FIELDS.includes(field)) out[input] = field === "totalAmount" ? "No total was found on the document." : "Not read from the document. Enter it from the original.";
    } else if (f.confidence < CONFIDENT) {
      out[input] = field === "totalAmount" ? `The total read (${f.value}) is uncertain. Check it against the document.`
        : field === "taxAmount" ? `The tax read (${f.value}) is uncertain. Check it against the document.`
        : "Uncertain. Check it against the document.";
    }
  }
  return out;
}

/** One line carrying the printed subtotal, or total minus tax when no subtotal is printed. The reviewer can split it. */
function firstLine(ex: Extraction | null) {
  const subtotal = ex?.fields.subtotal.value, tax = ex?.fields.taxAmount.value, total = ex?.fields.totalAmount.value, number = ex?.fields.invoiceNumber.value;
  const amount = subtotal ?? (total ? toDecimal(total).minus(toDecimal(tax ?? "0")).toString() : "");
  return { description: number ? `Invoice ${number}` : "", quantity: "1", unitAmount: amount };
}

export default async function DocumentPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePageSession("invoice:read");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const d = await getDocumentReview(s.organizationId, id);
  if (!d) notFound();
  const { doc, extraction: ex } = d;
  const canReview = can(s, "document:review") && can(s, "invoice:write");
  const reading = doc.status === "uploaded" || (doc.status === "processing" && !isStale(doc.processingStartedAt));
  const stalled = doc.status === "processing" && !reading;
  const reviewable = ["extracted", "needs_review", "awaiting_budget", "failed"].includes(doc.status);
  const showForm = canReview && reviewable;

  const [vendors, subscriptions, currencies, refs] = showForm
    ? await Promise.all([listVendorOptions(s.organizationId), listSubscriptionOptions(s.organizationId), listCurrencies(), listReferenceOptions(s.organizationId)])
    : [[], [], [], null];
  const value = (f: FieldName) => ex?.fields[f].value ?? undefined;
  const vendor = vendors.find((v) => v.id === ex?.vendorId);
  const currency = currencies.find((c) => c.code === value("currency"))?.code;
  const paidRule = s.invoicesArrivePaid;
  // Being marked as paid is only worth checking when payments are recorded separately.
  const remarks = ex ? [...reviewRemarks(paidRule ? { ...ex, flags: ex.flags.filter((f) => f !== "marked_paid") } : ex), ...(ex.aiNote ? [ex.aiNote] : [])] : [];
  const readAgain = reprocessDocumentAction.bind(null, doc.id);

  return (
    <>
      {reading && <AutoRefresh />}
      <PageHeader title="Review document" actions={<StatusBadge status={doc.status} />}
        description={`Uploaded ${formatDate(doc.createdAt.toISOString())} by ${d.uploadedBy}.${ex?.stages.length ? ` Read with ${ex.stages.map((x) => STAGE_TEXT[x] ?? x).join(", then ")}.` : ""}`} />

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div className="xl:sticky xl:top-20"><DocumentPreview id={doc.id} filename={doc.originalFilename} pages={doc.pageCount ?? 1} /></div>

        <div className="flex min-w-0 flex-col gap-6">
          {reading && (
            <Panel className="p-5">
              <p className="font-semibold">Reading the document…</p>
              <p className="mt-1 text-[13.5px] text-muted">This usually takes a few seconds, longer for scans. The page updates by itself.</p>
              {doc.status === "uploaded" && canReview && <ActionForm action={readAgain} submitLabel="Read it now" pendingLabel="Reading…" variant="secondary" className="mt-3" />}
            </Panel>
          )}
          {stalled && (
            <Panel className="p-5">
              <p className="font-semibold">Reading stopped before it finished</p>
              {canReview && <ActionForm action={readAgain} submitLabel="Read again" pendingLabel="Reading…" variant="secondary" className="mt-3" />}
            </Panel>
          )}

          {doc.status === "linked" && doc.linkedInvoiceId && (
            <Panel className="flex flex-wrap items-center justify-between gap-3 p-5">
              <div>
                <p className="font-semibold">Linked to invoice {d.linkedNumber}</p>
                <p className="text-[13px] text-muted">This file is kept as the invoice&apos;s source.</p>
              </div>
              <ButtonLink href={`/invoices/${doc.linkedInvoiceId}`}>Open invoice</ButtonLink>
            </Panel>
          )}

          {doc.status === "rejected" && (
            <Panel className="p-5">
              <p className="font-semibold">Rejected</p>
              {doc.rejectedReason && <p className="mt-1 text-[13.5px] text-ink-2">{doc.rejectedReason}</p>}
              {canReview && <div className="mt-3"><ConfirmAction action={reopenDocumentAction.bind(null, doc.id)} label="Reopen" title="Reopen this document?" body="It goes back to the review list." /></div>}
            </Panel>
          )}

          {reviewable && d.duplicate && (
            <div className="rounded-[var(--radius-panel)] border border-warning-ink/25 bg-warning-soft px-5 py-4">
              <p className="font-semibold text-warning-ink">Invoice {d.duplicate.invoiceNumber} from this vendor is already recorded</p>
              <p className="mt-1 text-[13.5px] text-ink-2">Attach this file to that invoice, or reject it as a copy.</p>
              <div className="mt-3 flex flex-wrap items-start gap-2">
                <ButtonLink href={`/invoices/${d.duplicate.id}`} variant="secondary">Open invoice</ButtonLink>
                {canReview && <ConfirmAction action={attachDocumentAction.bind(null, doc.id, d.duplicate.id)} label="Attach to invoice" title="Attach this file?" body="It becomes the invoice's source file. The invoice's details don't change." />}
              </div>
            </div>
          )}

          {reviewable && (remarks.length > 0 || doc.failureReason) && (
            <Panel className="p-5">
              <h2 className="text-[15px] font-bold">Check these points</h2>
              <ul className="mt-2 flex list-disc flex-col gap-1 pl-5 text-[13.5px] text-ink-2">
                {doc.failureReason && <li>{doc.failureReason} You can still enter the details by hand.</li>}
                {remarks.map((r) => <li key={r}>{r}</li>)}
              </ul>
            </Panel>
          )}

          {showForm && refs && (
            <Panel className="p-6">
              <h2 className="text-[15px] font-bold">Invoice details</h2>
              <p className="mb-5 mt-0.5 text-[13px] text-muted">
                Compare each field with the document.
                {!vendor && can(s, "vendor:write") && (
                  <> New vendor? <Link className="font-medium text-primary hover:underline" href={`/vendors/new${value("vendor") ? `?name=${encodeURIComponent(value("vendor")!)}` : ""}`}>Add it</Link>, then come back and choose Read again.</>
                )}
              </p>
              <InvoiceForm
                key={doc.updatedAt.getTime()}
                action={createFromDocumentAction.bind(null, doc.id)} submitLabel="Create draft invoice" cancelHref="/documents"
                vendors={vendors} subscriptions={subscriptions} categories={refs.categories} currencies={currencies} today={todayInTz(s.timezone)}
                initial={{
                  vendorId: vendor?.id, subscriptionId: vendor ? d.suggestedSubscriptionId : null, categoryId: vendor?.defaultCategoryId,
                  invoiceNumber: value("invoiceNumber"), invoiceDate: value("invoiceDate"), dueDate: value("dueDate"),
                  periodStart: value("periodStart"), periodEnd: value("periodEnd"), currency, taxAmount: value("taxAmount"), lines: [firstLine(ex)],
                }}
                paidRule={paidRule ? { canConfirm: can(s, "invoice:approve"), initial: d.payment } : undefined}
                review={{ warnings: reviewWarnings(ex), documentTotal: value("totalAmount") ?? null, currencyRead: !!currency }} />
            </Panel>
          )}

          {showForm && (
            <Panel className="flex flex-wrap items-start gap-2 p-5">
              <ConfirmAction action={readAgain} label="Read again" title="Read this document again?" body="Useful after adding a vendor. Anything typed in the form above is replaced." />
              <ConfirmAction action={rejectDocumentAction.bind(null, doc.id)} label="Reject" variant="ghost" danger title="Reject this document?"
                body="The file is kept for the audit trail, and you can reopen it." reason={{ label: "Reason", required: true, placeholder: "Not an invoice, duplicate copy, wrong company…" }} />
            </Panel>
          )}
          {reviewable && !canReview && <Panel className="p-5 text-[13.5px] text-muted">A finance team member will confirm this document.</Panel>}
        </div>
      </div>
    </>
  );
}
