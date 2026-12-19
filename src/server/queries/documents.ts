import "server-only";
import { and, desc, eq, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { documents, documentExtractions, invoices, payments, users, subscriptions } from "@/db/schema";
import { findDuplicateInvoice } from "@/server/domain/invoices";
import type { StoredExtraction } from "@/server/extraction/pipeline";
import { readPayment } from "@/server/extraction/rules";

export const DOCUMENT_FILTERS = ["review", "linked", "rejected", "all"] as const;
export type DocumentFilter = (typeof DOCUMENT_FILTERS)[number];
const OPEN_STATUSES = ["uploaded", "processing", "awaiting_budget", "needs_review", "extracted", "failed"] as const;

/** A field value from the newest extraction. Column names are fully qualified (see M2 notes on Drizzle subqueries). */
const latestField = (field: string): SQL<string | null> => sql<string | null>`(SELECT e.result->'fields'->${sql.raw(`'${field}'`)}->>'value'
  FROM document_extractions e WHERE e.document_id = "documents"."id" ORDER BY e.created_at DESC LIMIT 1)`;

export async function listDocuments(org: string, opts: { filter?: DocumentFilter; q?: string } = {}) {
  const f = opts.filter ?? "review";
  const q = opts.q?.trim().slice(0, 100).replace(/[%_\\]/g, "\\$&");
  return db.select({
    id: documents.id, filename: documents.originalFilename, status: documents.status, createdAt: documents.createdAt,
    uploadedBy: users.name, linkedInvoiceId: documents.linkedInvoiceId, linkedNumber: invoices.invoiceNumber,
    vendor: latestField("vendor"), invoiceNumber: latestField("invoiceNumber"), total: latestField("totalAmount"), currency: latestField("currency"),
  }).from(documents)
    .innerJoin(users, eq(users.id, documents.uploadedBy))
    .leftJoin(invoices, eq(invoices.id, documents.linkedInvoiceId))
    .where(and(eq(documents.organizationId, org),
      f === "review" ? inArray(documents.status, [...OPEN_STATUSES]) : f === "all" ? undefined : eq(documents.status, f),
      q ? or(ilike(documents.originalFilename, `%${q}%`), ilike(latestField("vendor"), `%${q}%`), ilike(latestField("invoiceNumber"), `%${q}%`)) : undefined))
    .orderBy(desc(documents.createdAt)).limit(300);
}

/** How the invoice was paid: as printed, or else the way this vendor was paid last time. The date is only ever the printed one. */
async function suggestPayment(org: string, ex: StoredExtraction | null) {
  const printed = readPayment(ex?.text ?? "");
  if (printed.card || !ex?.vendorId) return { on: printed.on, method: printed.card ? "card" as const : null, account: printed.card };
  const [last] = await db.select({ method: payments.method, account: payments.accountNickname }).from(payments)
    .where(and(eq(payments.organizationId, org), eq(payments.vendorId, ex.vendorId), eq(payments.status, "verified")))
    .orderBy(desc(payments.paymentDate), desc(payments.createdAt)).limit(1);
  return { on: printed.on, method: last?.method ?? null, account: last?.account ?? null };
}

export async function getDocumentReview(org: string, id: string) {
  const [doc] = await db.select({ doc: documents, uploadedBy: users.name, linkedNumber: invoices.invoiceNumber })
    .from(documents).innerJoin(users, eq(users.id, documents.uploadedBy)).leftJoin(invoices, eq(invoices.id, documents.linkedInvoiceId))
    .where(and(eq(documents.id, id), eq(documents.organizationId, org)));
  if (!doc) return null;
  const [row] = await db.select().from(documentExtractions)
    .where(and(eq(documentExtractions.documentId, id), eq(documentExtractions.organizationId, org))).orderBy(desc(documentExtractions.createdAt)).limit(1);
  const ex = (row?.result ?? null) as StoredExtraction | null;

  // Looked up live, not stored: the invoice may have been entered after the document was read.
  const number = ex?.fields.invoiceNumber.value;
  const duplicate = ex?.vendorId && number && doc.doc.status !== "linked" ? await findDuplicateInvoice(db, org, ex.vendorId, number) : null;
  // Suggest a subscription only when the vendor has exactly one live one.
  const subs = ex?.vendorId ? await db.select({ id: subscriptions.id }).from(subscriptions)
    .where(and(eq(subscriptions.organizationId, org), eq(subscriptions.vendorId, ex.vendorId), inArray(subscriptions.status, ["trial", "active", "paused"]))).limit(2) : [];
  return { ...doc, extraction: ex, duplicate, suggestedSubscriptionId: subs.length === 1 ? subs[0]!.id : null, payment: await suggestPayment(org, ex) };
}
