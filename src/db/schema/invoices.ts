import { pgTable, uuid, text, integer, pgEnum, date, index, uniqueIndex, check, numeric } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { organizations, users } from "./auth";
import { vendors } from "./vendors";
import { subscriptions } from "./subscriptions";
import { categories } from "./org";
import { id, ts, createdAt, updatedAt, money, currency } from "./_columns";

/**
 * draft   — captured (manually or from extraction) but not yet approved; never counts as payable
 * open    — approved and payable, nothing (net) allocated
 * partially_paid / paid — derived from verified allocations + approved credits, updated transactionally
 * void    — cancelled; excluded from balances, kept for audit
 * disputed — payable amount contested; excluded from overdue alerts
 * "overdue" is NOT stored: it is open/partially_paid with due_date < today.
 */
export const invoiceStatusEnum = pgEnum("invoice_status", [
  "draft", "open", "partially_paid", "paid", "void", "disputed",
]);

/** `card` = paid by card, when the invoice doesn't say whether it was credit or debit. */
export const paymentMethodEnum = pgEnum("payment_method", [
  "bank_transfer", "credit_card", "debit_card", "ach", "wire", "check", "direct_debit", "other", "card",
]);

export const invoiceSourceEnum = pgEnum("invoice_source", ["manual", "document"]);

export const invoices = pgTable("invoices", {
  id: id(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  vendorId: uuid("vendor_id").notNull().references(() => vendors.id),
  subscriptionId: uuid("subscription_id").references(() => subscriptions.id),
  categoryId: uuid("category_id").references(() => categories.id),
  invoiceNumber: text("invoice_number").notNull(),
  /** Uppercased, whitespace-stripped invoice number for duplicate detection. */
  normalizedNumber: text("normalized_number").notNull(),
  invoiceDate: date("invoice_date").notNull(),
  dueDate: date("due_date"),
  periodStart: date("period_start"),
  periodEnd: date("period_end"),
  currencyCode: currency().notNull(),
  subtotal: money("subtotal").notNull().default("0"),
  discountAmount: money("discount_amount").notNull().default("0"),
  taxAmount: money("tax_amount").notNull().default("0"),
  totalAmount: money("total_amount").notNull(),
  status: invoiceStatusEnum("status").notNull().default("draft"),
  source: invoiceSourceEnum("source").notNull().default("manual"),
  documentId: uuid("document_id"),
  /** Already paid when it was entered: how and when. Approval turns this into a real payment; the balance never reads it. */
  paidOn: date("paid_on"),
  paidMethod: paymentMethodEnum("paid_method"),
  paidAccount: text("paid_account"),
  approvedBy: uuid("approved_by").references(() => users.id),
  approvedAt: ts("approved_at"),
  voidedBy: uuid("voided_by").references(() => users.id),
  voidedAt: ts("voided_at"),
  voidReason: text("void_reason"),
  notes: text("notes"),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  // Duplicate prevention: same vendor + invoice number can exist only once unless voided.
  uniqueIndex("invoices_dup_uq")
    .on(t.organizationId, t.vendorId, t.normalizedNumber)
    .where(sql`status <> 'void'`),
  index("invoices_org_status_due_idx").on(t.organizationId, t.status, t.dueDate),
  index("invoices_subscription_idx").on(t.subscriptionId),
  index("invoices_vendor_idx").on(t.vendorId),
  check("invoices_total_ck", sql`${t.totalAmount} >= 0`),
  check("invoices_paid_ck", sql`(${t.paidOn} IS NULL) = (${t.paidMethod} IS NULL)`),
]);

export const invoiceLines = pgTable("invoice_lines", {
  id: id(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  invoiceId: uuid("invoice_id").notNull().references(() => invoices.id, { onDelete: "cascade" }),
  description: text("description").notNull(),
  quantity: numeric("quantity", { precision: 14, scale: 4 }).notNull().default("1"),
  unitAmount: money("unit_amount").notNull(),
  lineTotal: money("line_total").notNull(),
  periodStart: date("period_start"),
  periodEnd: date("period_end"),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: createdAt(),
}, (t) => [index("invoice_lines_invoice_idx").on(t.invoiceId)]);

export const creditNoteStatusEnum = pgEnum("credit_note_status", ["draft", "approved", "void"]);

/** A vendor credit. When approved and linked to an invoice it reduces that invoice's balance. */
export const creditNotes = pgTable("credit_notes", {
  id: id(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  vendorId: uuid("vendor_id").notNull().references(() => vendors.id),
  invoiceId: uuid("invoice_id").references(() => invoices.id),
  creditNumber: text("credit_number"),
  issueDate: date("issue_date").notNull(),
  currencyCode: currency().notNull(),
  amount: money("amount").notNull(),
  reason: text("reason"),
  status: creditNoteStatusEnum("status").notNull().default("draft"),
  approvedBy: uuid("approved_by").references(() => users.id),
  approvedAt: ts("approved_at"),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index("credit_notes_invoice_idx").on(t.invoiceId),
  check("credit_notes_amount_ck", sql`${t.amount} > 0`),
]);
