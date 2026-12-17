import "server-only";
import { and, desc, eq, ilike, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { payments, paymentAllocations, refunds, vendors, invoices, users } from "@/db/schema";
import { invoiceBalanceSql } from "@/server/finance/balances";

export const PAYMENT_FILTERS = ["pending", "verified", "failed", "reversed", "all"] as const;
export type PaymentFilter = (typeof PAYMENT_FILTERS)[number];

export async function listPayments(org: string, opts: { filter?: PaymentFilter; q?: string } = {}) {
  const f = opts.filter ?? "all";
  const q = opts.q?.trim().slice(0, 100).replace(/[%_\\]/g, "\\$&");
  return db.select({
    id: payments.id, paymentDate: payments.paymentDate, currency: payments.currencyCode, amount: payments.amount, method: payments.method,
    status: payments.status, reference: payments.reference, vendor: vendors.name, vendorId: vendors.id,
    allocated: sql<string>`COALESCE((SELECT SUM(pa.amount) FROM payment_allocations pa WHERE pa.payment_id = "payments"."id" AND pa.reversed_at IS NULL), 0)`,
  }).from(payments).innerJoin(vendors, eq(vendors.id, payments.vendorId))
    .where(and(
      eq(payments.organizationId, org),
      f === "all" ? undefined : eq(payments.status, f),
      q ? or(ilike(payments.reference, `%${q}%`), ilike(vendors.name, `%${q}%`)) : undefined,
    ))
    .orderBy(desc(payments.paymentDate), desc(payments.createdAt))
    .limit(500);
}

export async function getPaymentDetail(org: string, id: string) {
  const [row] = await db.select({ payment: payments, vendor: { id: vendors.id, name: vendors.name } })
    .from(payments).innerJoin(vendors, eq(vendors.id, payments.vendorId))
    .where(and(eq(payments.id, id), eq(payments.organizationId, org)));
  if (!row) return null;
  const p = row.payment;
  const [allocations, refundRows, people] = await Promise.all([
    db.select({
      id: paymentAllocations.id, amount: paymentAllocations.amount, reversedAt: paymentAllocations.reversedAt, reversalReason: paymentAllocations.reversalReason,
      invoiceId: invoices.id, invoiceNumber: invoices.invoiceNumber, invoiceStatus: invoices.status, invoiceTotal: invoices.totalAmount, invoiceBalance: invoiceBalanceSql,
    }).from(paymentAllocations).innerJoin(invoices, eq(invoices.id, paymentAllocations.invoiceId))
      .where(and(eq(paymentAllocations.paymentId, id), eq(paymentAllocations.organizationId, org))).orderBy(desc(paymentAllocations.createdAt)),
    db.select().from(refunds).where(and(eq(refunds.paymentId, id), eq(refunds.organizationId, org))).orderBy(desc(refunds.refundDate)),
    db.select({ id: users.id, name: users.name }).from(users)
      .where(sql`${users.id} IN (${sql.join([p.createdBy, p.verifiedBy, p.reversedBy].filter((x): x is string => !!x).map((x) => sql`${x}`).concat([sql`NULL`]), sql`, `)})`),
  ]);
  const name = (uid: string | null) => people.find((u) => u.id === uid)?.name ?? null;
  return { ...row, allocations, refunds: refundRows, createdByName: name(p.createdBy), verifiedByName: name(p.verifiedBy), reversedByName: name(p.reversedBy) };
}
