import { pgTable, uuid, text, integer, pgEnum, jsonb, boolean, index, uniqueIndex, numeric } from "drizzle-orm/pg-core";
import { organizations, users } from "./auth";
import { invoices } from "./invoices";
import { vendors } from "./vendors";
import { id, ts, createdAt, updatedAt } from "./_columns";

export const documentStatusEnum = pgEnum("document_status", [
  "uploaded",        // stored, awaiting scan/extraction
  "processing",
  "awaiting_budget", // AI budget exhausted; queued
  "needs_review",    // human verification required
  "extracted",       // all required fields confident, awaiting human confirmation
  "linked",          // invoice created/linked
  "rejected",
  "failed",
]);

export const scanStatusEnum = pgEnum("scan_status", ["pending", "clean", "infected", "skipped"]);

export const documents = pgTable("documents", {
  id: id(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  uploadedBy: uuid("uploaded_by").notNull().references(() => users.id),
  originalFilename: text("original_filename").notNull(),
  storageKey: text("storage_key").notNull(),
  contentType: text("content_type").notNull(),
  fileSizeBytes: integer("file_size_bytes").notNull(),
  sha256: text("sha256").notNull(),
  scanStatus: scanStatusEnum("scan_status").notNull().default("pending"),
  status: documentStatusEnum("status").notNull().default("uploaded"),
  linkedInvoiceId: uuid("linked_invoice_id").references(() => invoices.id),
  linkedAt: ts("linked_at"),
  linkedBy: uuid("linked_by").references(() => users.id),
  pageCount: integer("page_count"),
  /** Set when a pipeline run claims the document; lets a stuck run be retried. */
  processingStartedAt: ts("processing_started_at"),
  failureReason: text("failure_reason"),
  rejectedReason: text("rejected_reason"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("documents_storage_key_uq").on(t.storageKey),
  // Dedupe is per organization only — never across tenants.
  uniqueIndex("documents_org_sha_uq").on(t.organizationId, t.sha256),
  index("documents_org_status_idx").on(t.organizationId, t.status),
]);

/** One row per pipeline run on a document. */
export const documentExtractions = pgTable("document_extractions", {
  id: id(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  documentId: uuid("document_id").notNull().references(() => documents.id, { onDelete: "cascade" }),
  pipelineVersion: text("pipeline_version").notNull(),
  /** Highest stage reached: text | ocr | ai_light | ai_advanced | manual */
  finalStage: text("final_stage").notNull(),
  result: jsonb("result"),
  uncertainties: jsonb("uncertainties").$type<string[]>(),
  confidence: numeric("confidence", { precision: 5, scale: 4 }),
  createdAt: createdAt(),
}, (t) => [index("document_extractions_doc_idx").on(t.documentId)]);

export const extractionFields = pgTable("extraction_fields", {
  id: id(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  extractionId: uuid("extraction_id").notNull().references(() => documentExtractions.id, { onDelete: "cascade" }),
  fieldName: text("field_name").notNull(),
  value: text("value"),
  confidence: numeric("confidence", { precision: 5, scale: 4 }),
  source: text("source").notNull(), // stage that produced the value
  uncertain: boolean("uncertain").notNull().default(false),
  correctedValue: text("corrected_value"),
  correctedBy: uuid("corrected_by").references(() => users.id),
  correctedAt: ts("corrected_at"),
}, (t) => [uniqueIndex("extraction_fields_uq").on(t.extractionId, t.fieldName)]);

/**
 * What Veltrix has learned about a vendor's invoices from human-confirmed documents.
 * Used by the stage-1 rule parser: no AI, no cost.
 */
export const vendorTemplates = pgTable("vendor_templates", {
  id: id(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  vendorId: uuid("vendor_id").notNull().references(() => vendors.id, { onDelete: "cascade" }),
  /** Normalized strings that identify this vendor on its invoices (name as printed, tax id, email domain). */
  anchors: jsonb("anchors").$type<string[]>().notNull().default([]),
  /** Shape of the vendor's invoice numbers: letters -> A, digits -> 9, separators kept (e.g. "AA-9999-9999"). */
  numberShapes: jsonb("number_shapes").$type<string[]>().notNull().default([]),
  currencyCode: text("currency_code"),
  confirmedCount: integer("confirmed_count").notNull().default(0),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex("vendor_templates_org_vendor_uq").on(t.organizationId, t.vendorId)]);
