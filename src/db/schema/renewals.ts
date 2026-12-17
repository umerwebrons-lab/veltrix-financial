import { pgTable, uuid, text, pgEnum, date, index, uniqueIndex } from "drizzle-orm/pg-core";
import { organizations, users } from "./auth";
import { subscriptions, subscriptionTerms } from "./subscriptions";
import { invoices } from "./invoices";
import { id, ts, createdAt, updatedAt, money, currency } from "./_columns";

/**
 * A forecast renewal. NOT an invoice and NOT a payment.
 * scheduled → (decision) renewed | cancelled | skipped. "due"/"past notice" are derived from dates.
 */
export const renewalStatusEnum = pgEnum("renewal_status", [
  "scheduled", "awaiting_approval", "renewed", "cancelled", "skipped",
]);

export const renewalDecisionEnum = pgEnum("renewal_decision", ["renew", "cancel", "renegotiate", "defer"]);

export const renewalOccurrences = pgTable("renewal_occurrences", {
  id: id(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  subscriptionId: uuid("subscription_id").notNull().references(() => subscriptions.id, { onDelete: "cascade" }),
  termId: uuid("term_id").notNull().references(() => subscriptionTerms.id),
  /** Billing date of this occurrence in the term's timezone. */
  scheduledDate: date("scheduled_date").notNull(),
  periodStart: date("period_start").notNull(),
  periodEnd: date("period_end").notNull(),
  /** Last day a cancellation can be given (scheduled_date - notice period). */
  noticeDeadline: date("notice_deadline").notNull(),
  expectedAmount: money("expected_amount").notNull(),
  currencyCode: currency().notNull(),
  status: renewalStatusEnum("status").notNull().default("scheduled"),
  linkedInvoiceId: uuid("linked_invoice_id").references(() => invoices.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  // Idempotency: regeneration can never duplicate an occurrence.
  uniqueIndex("renewal_occ_sub_date_uq").on(t.subscriptionId, t.scheduledDate),
  index("renewal_occ_org_date_idx").on(t.organizationId, t.scheduledDate),
  index("renewal_occ_org_notice_idx").on(t.organizationId, t.noticeDeadline),
]);

export const renewalDecisions = pgTable("renewal_decisions", {
  id: id(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  occurrenceId: uuid("occurrence_id").notNull().references(() => renewalOccurrences.id, { onDelete: "cascade" }),
  decidedBy: uuid("decided_by").notNull().references(() => users.id),
  decision: renewalDecisionEnum("decision").notNull(),
  notes: text("notes"),
  newAmount: money("new_amount"),
  deferToDate: date("defer_to_date"),
  createdAt: createdAt(),
}, (t) => [index("renewal_dec_occurrence_idx").on(t.occurrenceId)]);

/** Reminder ledger: (occurrence, kind, user) is sent at most once. */
export const renewalReminders = pgTable("renewal_reminders", {
  id: id(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  occurrenceId: uuid("occurrence_id").notNull().references(() => renewalOccurrences.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(), // e.g. "renewal_30d", "notice_7d"
  sentAt: ts("sent_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("renewal_reminders_uq").on(t.occurrenceId, t.kind, t.userId)]);
