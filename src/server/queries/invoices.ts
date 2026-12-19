import "server-only";
import { and, asc, desc, eq, ilike, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { invoices, invoiceLines, vendors, subscriptions, categories, paymentAllocations, payments, creditNotes, users } from "@/db/schema";
import { invoiceBalanceSql, payableInvoiceSql } from "@/server/finance/balances";

export const INVOICE_FILTERS = ["all", "unpaid", "overdue", "draft", "paid", "disputed", "void"] as const;
export type InvoiceFilter = (typeof INVOICE_FILTERS)[number];

export async function listInvoices(org: string, today: string, opts: { filter?: InvoiceFilter; q?: string; vendorId?: string } = {}) {
  const f = opts.filter ?? "unpaid";
  const q = opts.q?.trim().slice(0, 100).replace(/[%_\\]/g, "\\$&");
  const byFilter = {
    unpaid: payableInvoiceSql,
    overdue: and(payableInvoiceSql, lt(invoices.dueDate, today)),
    draft: eq(invoices.status, "draft"),
    paid: eq(invoices.status, "paid"),
    disputed: eq(invoices.status, "disputed"),
    void: eq(invoices.status, "void"),
    all: undefined,
  }[f];
  return db.select({
    id: invoices.id, invoiceNumber: invoices.invoiceNumber, invoiceDate: invoices.invoiceDate, dueDate: invoices.dueDate,
    currency: invoices.currencyCode, total: invoices.totalAmount, status: invoices.status, source: invoices.source,
    vendorId: vendors.id, vendor: vendors.name, subscription: subscriptions.name, balance: invoiceBalanceSql,
  }).from(invoices)
    .innerJoin(vendors, eq(vendors.id, invoices.vendorId))
    .leftJoin(subscriptions, eq(subscriptions.id, invoices.subscriptionId))
    .where(and(
      eq(invoices.organizationId, org), byFilter,
      opts.vendorId ? eq(invoices.vendorId, opts.vendorId) : undefined,
      q ? or(ilike(invoices.invoiceNumber, `%${q}%`), ilike(vendors.name, `%${q}%`)) : undefined,
    ))
    .orderBy(f === "unpaid" || f === "overdue" ? asc(sql`COALESCE(${invoices.dueDate}, ${invoices.invoiceDate})`) : desc(invoices.invoiceDate))
    .limit(500);
}

export async function getInvoiceDetail(org: string, id: string) {
  const [row] = await db.select({
    invoice: invoices, vendor: { id: vendors.id, name: vendors.name }, subscription: { id: subscriptions.id, name: subscriptions.name },
    category: categories.name, balance: invoiceBalanceSql,
  }).from(invoices)
    .innerJoin(vendors, eq(vendors.id, invoices.vendorId))
    .leftJoin(subscriptions, eq(subscriptions.id, invoices.subscriptionId))
    .leftJoin(categories, eq(categories.id, invoices.categoryId))
    .where(and(eq(invoices.id, id), eq(invoices.organizationId, org)));
  if (!row) return null;
  const [lines, allocations, credits, people] = await Promise.all([
    db.select().from(invoiceLines).where(and(eq(invoiceLines.invoiceId, id), eq(invoiceLines.organizationId, org))).orderBy(asc(invoiceLines.sortOrder)),
    db.select({
      id: paymentAllocations.id, amount: paymentAllocations.amount, reversedAt: paymentAllocations.reversedAt, reversalReason: paymentAllocations.reversalReason,
      paymentId: payments.id, paymentDate: payments.paymentDate, paymentStatus: payments.status, reference: payments.reference, method: payments.method,
      account: payments.accountNickname, settlesInvoiceId: payments.settlesInvoiceId,
    }).from(paymentAllocations).innerJoin(payments, eq(payments.id, paymentAllocations.paymentId))
      .where(and(eq(paymentAllocations.invoiceId, id), eq(paymentAllocations.organizationId, org))).orderBy(desc(payments.paymentDate)),
    db.select().from(creditNotes).where(and(eq(creditNotes.invoiceId, id), eq(creditNotes.organizationId, org))).orderBy(desc(creditNotes.issueDate)),
    db.select({ id: users.id, name: users.name }).from(users)
      .where(inArray(users.id, [row.invoice.approvedBy, row.invoice.voidedBy, row.invoice.createdBy].filter((x): x is string => !!x).concat(["00000000-0000-0000-0000-000000000000"]))),
  ]);
  const name = (uid: string | null) => people.find((p) => p.id === uid)?.name ?? null;
  return { ...row, lines, allocations, credits, approvedByName: name(row.invoice.approvedBy), voidedByName: name(row.invoice.voidedBy), createdByName: name(row.invoice.createdBy) };
}

/** Payable invoices with their allocatable headroom (balance minus pending allocations), for payment allocation. */
export async function listAllocatableInvoices(org: string, vendorId?: string) {
  return db.select({
    id: invoices.id, vendorId: invoices.vendorId, invoiceNumber: invoices.invoiceNumber, dueDate: invoices.dueDate, currency: invoices.currencyCode,
    total: invoices.totalAmount, balance: invoiceBalanceSql,
    pending: sql<string>`COALESCE((SELECT SUM(pa.amount) FROM payment_allocations pa JOIN payments p ON p.id = pa.payment_id
      WHERE pa.invoice_id = "invoices"."id" AND pa.reversed_at IS NULL AND p.status = 'pending'), 0)`,
  }).from(invoices)
    .where(and(eq(invoices.organizationId, org), payableInvoiceSql, vendorId ? eq(invoices.vendorId, vendorId) : undefined))
    .orderBy(asc(sql`COALESCE(${invoices.dueDate}, ${invoices.invoiceDate})`))
    .limit(1000);
}

export async function draftCount(org: string) {
  const [r] = await db.select({ n: sql<number>`COUNT(*)`.mapWith(Number) }).from(invoices)
    .where(and(eq(invoices.organizationId, org), eq(invoices.status, "draft"), isNull(invoices.voidedAt)));
  return r?.n ?? 0;
}
