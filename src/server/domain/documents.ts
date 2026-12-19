import { randomUUID } from "node:crypto";
import { and, eq, desc, ne } from "drizzle-orm";
import { db } from "@/db";
import { documents, documentExtractions, extractionFields, invoices, vendors, vendorTemplates, users, memberships } from "@/db/schema";
import { writeAudit } from "@/lib/audit";
import { getStore, buildStorageKey } from "@/lib/storage";
import { sniffType, sha256Hex, safeDisplayName, scanForMalware, imageDimensions, MAX_IMAGE_PIXELS, MAX_UPLOAD_BYTES, MAX_PDF_PAGES, ACCEPTED_TYPES } from "@/lib/files";
import { log as logger } from "@/lib/logger";
import { toDecimal } from "@/lib/money";
import { pdfInfo } from "@/server/extraction/read";
import { learnAnchors, type StoredExtraction } from "@/server/extraction/pipeline";
import { numberShape, type FieldName } from "@/server/extraction/rules";
import { type Actor, DomainError, assertCan, auditActor, clean, isUniqueViolation } from "./common";
import { finishPaidInvoiceTx, insertInvoiceTx, normalizeInvoiceNumber, type InvoiceInput } from "./invoices";

export type UploadResult = { id: string; existing: boolean; status: string };

const ACCEPTED_LIST = Object.values(ACCEPTED_TYPES).join(", ");

/**
 * Stores an uploaded invoice document privately. The file type comes from its bytes; the original
 * filename is display-only. Identical files in the same organization are stored once.
 */
export async function uploadDocument(actor: Actor, input: { filename: string; bytes: Uint8Array }): Promise<UploadResult> {
  assertCan(actor, "document:upload");
  const { bytes } = input;
  if (!bytes.length) throw new DomainError("invalid", "The file is empty.");
  if (bytes.length > MAX_UPLOAD_BYTES) throw new DomainError("invalid", `Files can be up to ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.`);
  const type = sniffType(bytes);
  if (!type) throw new DomainError("invalid", `Only ${ACCEPTED_LIST} files can be uploaded.`);
  const org = actor.organizationId;
  const sha = sha256Hex(bytes);

  const [existing] = await db.select({ id: documents.id, status: documents.status }).from(documents)
    .where(and(eq(documents.organizationId, org), eq(documents.sha256, sha)));
  if (existing) return { id: existing.id, existing: true, status: existing.status };

  let pageCount: number | null = type === "application/pdf" ? null : 1;
  if (type === "application/pdf") {
    try {
      pageCount = (await pdfInfo(bytes)).pages;
    } catch {
      throw new DomainError("invalid", "This PDF can't be opened. It may be damaged or password-protected.");
    }
    if (pageCount > MAX_PDF_PAGES) throw new DomainError("invalid", `PDFs can have up to ${MAX_PDF_PAGES} pages.`);
  }

  if (type !== "application/pdf") {
    const dim = imageDimensions(bytes, type);
    if (!dim?.width || !dim.height) throw new DomainError("invalid", "This image can't be opened. It may be damaged.");
    if (dim.width * dim.height > MAX_IMAGE_PIXELS) throw new DomainError("invalid", "This image is too large. Use a smaller scan or a PDF.");
  }

  let scan;
  try {
    scan = await scanForMalware(bytes);
  } catch (e) {
    logger.error("document.scan_unavailable", { org_id: org, error: (e as Error).message });
    throw new DomainError("conflict", "The virus scanner is unavailable, so the file wasn't accepted. Try again shortly.");
  }
  if (scan.status === "infected") {
    await writeAudit(db, auditActor(actor), { action: "document.rejected_malware", resourceType: "document", after: { sha256: sha, signature: scan.signature } });
    throw new DomainError("invalid", "This file failed the virus scan and wasn't stored.");
  }

  const id = randomUUID();
  const storageKey = buildStorageKey(org, id);
  await getStore().put(storageKey, bytes, type);
  try {
    return await db.transaction(async (tx) => {
      const [doc] = await tx.insert(documents).values({
        id, organizationId: org, uploadedBy: actor.userId, originalFilename: safeDisplayName(input.filename), storageKey,
        contentType: type, fileSizeBytes: bytes.length, sha256: sha, scanStatus: scan.status, status: "uploaded", pageCount,
      }).returning();
      await writeAudit(tx, auditActor(actor), { action: "document.upload", resourceType: "document", resourceId: id,
        after: { filename: doc!.originalFilename, contentType: type, size: bytes.length, sha256: sha, scan: scan.status } });
      return { id, existing: false, status: "uploaded" };
    });
  } catch (e) {
    await getStore().delete(storageKey).catch(() => undefined);
    if (isUniqueViolation(e, "documents_org_sha_uq")) {
      const [dup] = await db.select({ id: documents.id, status: documents.status }).from(documents).where(and(eq(documents.organizationId, org), eq(documents.sha256, sha)));
      if (dup) return { id: dup.id, existing: true, status: dup.status };
    }
    throw e;
  }
}

async function lockDocument(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], actor: Actor, id: string) {
  const [doc] = await tx.select().from(documents).where(and(eq(documents.id, id), eq(documents.organizationId, actor.organizationId))).for("update");
  if (!doc) throw new DomainError("not_found", "Document not found.");
  return doc;
}

/** Org-scoped lookup used by routes and actions before touching a document. */
export async function getDocumentRow(actor: Actor, id: string) {
  const [doc] = await db.select().from(documents).where(and(eq(documents.id, id), eq(documents.organizationId, actor.organizationId)));
  if (!doc) throw new DomainError("not_found", "Document not found.");
  return doc;
}

export async function readDocumentFile(actor: Actor, id: string) {
  assertCan(actor, "invoice:read");
  const doc = await getDocumentRow(actor, id);
  return { doc, bytes: await getStore().get(doc.storageKey) };
}

const REVIEWABLE = ["extracted", "needs_review", "awaiting_budget", "failed"] as const;

export async function rejectDocument(actor: Actor, id: string, reasonRaw: string): Promise<void> {
  assertCan(actor, "document:review");
  const reason = clean(reasonRaw, 500);
  if (!reason) throw new DomainError("invalid", "Say why the document is rejected.");
  await db.transaction(async (tx) => {
    const doc = await lockDocument(tx, actor, id);
    if (doc.status === "linked") throw new DomainError("conflict", "This document is already linked to an invoice.");
    if (doc.status === "rejected") return;
    await tx.update(documents).set({ status: "rejected", rejectedReason: reason, processingStartedAt: null, updatedAt: new Date() }).where(eq(documents.id, id));
    await writeAudit(tx, auditActor(actor), { action: "document.reject", resourceType: "document", resourceId: id, before: { status: doc.status }, after: { reason } });
  });
}

export async function reopenDocument(actor: Actor, id: string): Promise<void> {
  assertCan(actor, "document:review");
  await db.transaction(async (tx) => {
    const doc = await lockDocument(tx, actor, id);
    if (doc.status !== "rejected") throw new DomainError("conflict", "Only rejected documents can be reopened.");
    await tx.update(documents).set({ status: "needs_review", rejectedReason: null, updatedAt: new Date() }).where(eq(documents.id, id));
    await writeAudit(tx, auditActor(actor), { action: "document.reopen", resourceType: "document", resourceId: id });
  });
}

/** Re-read is allowed for anything not linked/rejected/in progress. */
export async function assertCanReprocess(actor: Actor, id: string): Promise<void> {
  assertCan(actor, "document:review");
  const doc = await getDocumentRow(actor, id);
  if (!["uploaded", ...REVIEWABLE].includes(doc.status) && !(doc.status === "processing" && isStale(doc.processingStartedAt))) {
    throw new DomainError("conflict", doc.status === "processing" ? "This document is being read right now." : "This document can't be re-read.");
  }
}

export const isStale = (startedAt: Date | null) => !startedAt || Date.now() - startedAt.getTime() > 10 * 60_000;

async function latestExtraction(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], org: string, documentId: string) {
  const [row] = await tx.select().from(documentExtractions)
    .where(and(eq(documentExtractions.documentId, documentId), eq(documentExtractions.organizationId, org)))
    .orderBy(desc(documentExtractions.createdAt)).limit(1);
  return row ?? null;
}

/**
 * Human confirmation (stage 5): creates an invoice from reviewed values and links the document.
 * It's a draft until approved. If the reviewer confirmed it was already paid (the organization's rule),
 * approval and payment follow in the same step, or it goes to an approver.
 */
export async function createInvoiceFromDocument(actor: Actor, documentId: string, input: InvoiceInput): Promise<{ invoiceId: string }> {
  assertCan(actor, "invoice:write");
  assertCan(actor, "document:review");
  try {
    return await db.transaction(async (tx) => {
      const doc = await lockDocument(tx, actor, documentId);
      if (doc.status === "linked") throw new DomainError("conflict", "This document is already linked to an invoice.", { invoiceId: doc.linkedInvoiceId });
      if (!(REVIEWABLE as readonly string[]).includes(doc.status)) throw new DomainError("conflict", doc.status === "rejected" ? "Reopen the document before creating an invoice." : "Wait until the document has been read.");
      const { id: invoiceId } = await insertInvoiceTx(tx, actor, { ...input, documentId }, "document");
      await tx.update(documents).set({ status: "linked", linkedInvoiceId: invoiceId, linkedAt: new Date(), linkedBy: actor.userId, updatedAt: new Date() }).where(eq(documents.id, documentId));

      const extraction = await latestExtraction(tx, actor.organizationId, documentId);
      const corrections = extraction ? await recordCorrections(tx, actor, extraction.id, extraction.result as StoredExtraction | null, input) : [];
      const [inv] = await tx.select().from(invoices).where(eq(invoices.id, invoiceId));
      await learnTemplate(tx, actor, input.vendorId, inv!.invoiceNumber, inv!.currencyCode, (extraction?.result as StoredExtraction | null)?.text ?? "");
      await writeAudit(tx, auditActor(actor), { action: "document.link", resourceType: "document", resourceId: documentId, after: { invoiceId, corrections } });
      if (input.paid) await finishPaidInvoiceTx(tx, actor, invoiceId);
      return { invoiceId };
    });
  } catch (e) {
    if (isUniqueViolation(e, "invoices_dup_uq")) throw new DomainError("duplicate", "This invoice number is already recorded for this vendor.");
    throw e;
  }
}

/** Duplicate case: the invoice already exists, so attach this document to it as its source. */
export async function attachDocumentToInvoice(actor: Actor, documentId: string, invoiceId: string): Promise<void> {
  assertCan(actor, "invoice:write");
  assertCan(actor, "document:review");
  await db.transaction(async (tx) => {
    const doc = await lockDocument(tx, actor, documentId);
    if (doc.status === "linked") throw new DomainError("conflict", "This document is already linked to an invoice.");
    if (!(REVIEWABLE as readonly string[]).includes(doc.status)) throw new DomainError("conflict", "This document can't be linked right now.");
    const [inv] = await tx.select().from(invoices).where(and(eq(invoices.id, invoiceId), eq(invoices.organizationId, actor.organizationId))).for("update");
    if (!inv) throw new DomainError("not_found", "Invoice not found.");
    if (inv.documentId && inv.documentId !== documentId) {
      const [other] = await tx.select({ status: documents.status }).from(documents).where(eq(documents.id, inv.documentId));
      if (other && other.status === "linked") throw new DomainError("conflict", "That invoice already has a source document.");
    }
    await tx.update(invoices).set({ documentId, updatedAt: new Date() }).where(eq(invoices.id, invoiceId));
    await tx.update(documents).set({ status: "linked", linkedInvoiceId: invoiceId, linkedAt: new Date(), linkedBy: actor.userId, updatedAt: new Date() }).where(eq(documents.id, documentId));
    await writeAudit(tx, auditActor(actor), { action: "document.attach", resourceType: "document", resourceId: documentId, after: { invoiceId } });
  });
}

type TxH = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Records what the reviewer changed versus what was read, so accuracy can be measured per stage. */
async function recordCorrections(tx: TxH, actor: Actor, extractionId: string, ex: StoredExtraction | null, input: InvoiceInput) {
  if (!ex) return [];
  const sumLines = input.lines.reduce((s, l) => s.plus(toDecimal(l.unitAmount.replace(/,/g, "") || "0").mul(toDecimal(l.quantity.replace(/,/g, "") || "0"))), toDecimal(0));
  const finalTotal = sumLines.minus(toDecimal(input.discountAmount || "0")).plus(toDecimal(input.taxAmount || "0"));
  const finals: Partial<Record<FieldName, string | null>> = {
    invoiceNumber: input.invoiceNumber, invoiceDate: input.invoiceDate, dueDate: input.dueDate ?? null,
    periodStart: input.periodStart ?? null, periodEnd: input.periodEnd ?? null, currency: input.currency.toUpperCase(),
    taxAmount: input.taxAmount || null, totalAmount: finalTotal.toString(),
  };
  const changed: string[] = [];
  for (const [f, finalValue] of Object.entries(finals) as [FieldName, string | null][]) {
    const read = ex.fields[f]?.value ?? null;
    const same = read == null && finalValue == null
      || (read != null && finalValue != null && (["taxAmount", "totalAmount", "subtotal"].includes(f)
        ? toDecimal(read).eq(toDecimal(finalValue))
        : f === "invoiceNumber" ? normalizeInvoiceNumber(read) === normalizeInvoiceNumber(finalValue) : read === finalValue));
    if (same) continue;
    changed.push(f);
    await tx.update(extractionFields).set({ correctedValue: finalValue, correctedBy: actor.userId, correctedAt: new Date() })
      .where(and(eq(extractionFields.extractionId, extractionId), eq(extractionFields.fieldName, f)));
  }
  if (ex.vendorId !== input.vendorId) {
    changed.push("vendor");
    await tx.update(extractionFields).set({ correctedValue: input.vendorId, correctedBy: actor.userId, correctedAt: new Date() })
      .where(and(eq(extractionFields.extractionId, extractionId), eq(extractionFields.fieldName, "vendor")));
  }
  return changed;
}

/** Learns what identifies this vendor's invoices, from human-confirmed values only. */
async function learnTemplate(tx: TxH, actor: Actor, vendorId: string, invoiceNumber: string, currency: string, text: string) {
  const org = actor.organizationId;
  // Domains of our own team appear on every vendor's invoices ("bill to"), so they never identify a vendor.
  const ownDomains = (await tx.select({ email: users.email }).from(memberships).innerJoin(users, eq(users.id, memberships.userId))
    .where(eq(memberships.organizationId, org))).map((u) => u.email.split("@")[1]?.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()).filter(Boolean);
  const [vendorRow] = await tx.select({ name: vendors.name }).from(vendors).where(and(eq(vendors.id, vendorId), eq(vendors.organizationId, org)));
  let anchors = text ? learnAnchors(text, vendorRow?.name ?? "").filter((a) => !ownDomains.includes(a)) : [];
  // An anchor seen on another vendor's template isn't distinctive: drop it from both.
  const others = await tx.select().from(vendorTemplates).where(and(eq(vendorTemplates.organizationId, org), ne(vendorTemplates.vendorId, vendorId)));
  for (const o of others) {
    const shared = o.anchors.filter((a) => anchors.includes(a));
    if (!shared.length) continue;
    anchors = anchors.filter((a) => !shared.includes(a));
    await tx.update(vendorTemplates).set({ anchors: o.anchors.filter((a) => !shared.includes(a)), updatedAt: new Date() }).where(eq(vendorTemplates.id, o.id));
  }
  const shape = numberShape(invoiceNumber.trim());
  const [t] = await tx.select().from(vendorTemplates).where(and(eq(vendorTemplates.organizationId, org), eq(vendorTemplates.vendorId, vendorId))).for("update");
  if (!t) {
    await tx.insert(vendorTemplates).values({ organizationId: org, vendorId, anchors, numberShapes: /\d/.test(shape) ? [shape] : [], currencyCode: currency, confirmedCount: 1 });
    return;
  }
  const mergedAnchors = [...new Set([...t.anchors, ...anchors])].slice(0, 20);
  const shapes = /\d/.test(shape) ? [shape, ...t.numberShapes.filter((s) => s !== shape)].slice(0, 5) : t.numberShapes;
  // A vendor that bills in several currencies has no single template currency.
  // Once mixed (null), it stays null.
  const currencyCode = t.currencyCode === currency ? currency : null;
  await tx.update(vendorTemplates).set({ anchors: mergedAnchors, numberShapes: shapes, currencyCode, confirmedCount: t.confirmedCount + 1, updatedAt: new Date() })
    .where(eq(vendorTemplates.id, t.id));
}
