import { pgTable, uuid, text, pgEnum, date, index, uniqueIndex, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { organizations, users } from "./auth";
import { invoices, paymentMethodEnum } from "./invoices";
import { vendors } from "./vendors";
import { id, ts, createdAt, updatedAt, money, currency } from "./_columns";

/**
 * pending  — recorded, not yet verified against bank/card evidence. Does NOT reduce balances.
 * verified — confirmed by an authorized user. Its active allocations reduce invoice balances.
 * failed   — never cleared.
 * reversed — verified then reversed (chargeback/bounce); all allocations are reversed.
 */
export const paymentStatusEnum = pgEnum("payment_status", ["pending", "verified", "failed", "reversed"]);

export const payments = pgTable("payments", {
  id: id(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  vendorId: uuid("vendor_id").notNull().references(() => vendors.id),
  reference: text("reference"),
  paymentDate: date("payment_date").notNull(),
  currencyCode: currency().notNull(),
  amount: money("amount").notNull(),
  method: paymentMethodEnum("method").notNull().default("bank_transfer"),
  accountNickname: text("account_nickname"),
  status: paymentStatusEnum("status").notNull().default("pending"),
  /** Client-supplied key; a repeated submission returns the original payment instead of posting twice. */
  idempotencyKey: text("idempotency_key"),
  /** Set when the payment was recorded together with an invoice that was already paid. Voiding that invoice reverses it. */
  settlesInvoiceId: uuid("settles_invoice_id").references(() => invoices.id),
  verifiedBy: uuid("verified_by").references(() => users.id),
  verifiedAt: ts("verified_at"),
  verificationNote: text("verification_note"),
  reversedBy: uuid("reversed_by").references(() => users.id),
  reversedAt: ts("reversed_at"),
  reversalReason: text("reversal_reason"),
  notes: text("notes"),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("payments_idempotency_uq").on(t.organizationId, t.idempotencyKey).where(sql`idempotency_key IS NOT NULL`),
  uniqueIndex("payments_settles_invoice_uq").on(t.settlesInvoiceId).where(sql`status = 'verified'`),
  index("payments_org_status_date_idx").on(t.organizationId, t.status, t.paymentDate),
  index("payments_vendor_idx").on(t.vendorId),
  check("payments_amount_ck", sql`${t.amount} > 0`),
]);

/** Allocation of (part of) a payment to an invoice. Same currency only. Reversal is a soft flag, never a delete. */
export const paymentAllocations = pgTable("payment_allocations", {
  id: id(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  paymentId: uuid("payment_id").notNull().references(() => payments.id),
  invoiceId: uuid("invoice_id").notNull().references(() => invoices.id),
  amount: money("amount").notNull(),
  reversedAt: ts("reversed_at"),
  reversedBy: uuid("reversed_by").references(() => users.id),
  reversalReason: text("reversal_reason"),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("payment_allocations_active_uq").on(t.paymentId, t.invoiceId).where(sql`reversed_at IS NULL`),
  index("payment_allocations_invoice_idx").on(t.invoiceId),
  check("payment_allocations_amount_ck", sql`${t.amount} > 0`),
]);

export const refundStatusEnum = pgEnum("refund_status", ["pending", "confirmed", "void"]);

/** Money returned by a vendor against a payment. Reduces net spend; does not by itself reopen invoices. */
export const refunds = pgTable("refunds", {
  id: id(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  paymentId: uuid("payment_id").notNull().references(() => payments.id),
  amount: money("amount").notNull(),
  currencyCode: currency().notNull(),
  refundDate: date("refund_date").notNull(),
  reason: text("reason"),
  status: refundStatusEnum("status").notNull().default("pending"),
  confirmedBy: uuid("confirmed_by").references(() => users.id),
  confirmedAt: ts("confirmed_at"),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index("refunds_payment_idx").on(t.paymentId),
  check("refunds_amount_ck", sql`${t.amount} > 0`),
]);
