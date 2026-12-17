import { eq, inArray, sql } from "drizzle-orm";
import type { DbOrTx } from "@/db";
import { invoices } from "@/db/schema";
import { toDecimal, Decimal, deriveInvoiceStatus, roundMoney } from "@/lib/money";

export type InvoiceLedger = {
  id: string;
  status: string;
  currency: string;
  vendorId: string;
  total: Decimal;
  verified: Decimal;   // active allocations of verified payments
  pending: Decimal;    // active allocations of pending payments
  credits: Decimal;    // approved credit notes
  outstanding: Decimal; // total − verified − credits (≥ 0)
  allocatable: Decimal; // outstanding − pending (≥ 0): the most a new allocation may take
};

/** Balances for invoices, computed inside the caller's transaction (call after locking rows FOR UPDATE). */
export async function invoiceLedgers(tx: DbOrTx, ids: string[]): Promise<Map<string, InvoiceLedger>> {
  if (!ids.length) return new Map();
  const rows = await tx.select({
    id: invoices.id, status: invoices.status, currency: invoices.currencyCode, vendorId: invoices.vendorId, total: invoices.totalAmount,
    verified: sql<string>`COALESCE((SELECT SUM(pa.amount) FROM payment_allocations pa JOIN payments p ON p.id = pa.payment_id
      WHERE pa.invoice_id = "invoices"."id" AND pa.reversed_at IS NULL AND p.status = 'verified'), 0)`,
    pending: sql<string>`COALESCE((SELECT SUM(pa.amount) FROM payment_allocations pa JOIN payments p ON p.id = pa.payment_id
      WHERE pa.invoice_id = "invoices"."id" AND pa.reversed_at IS NULL AND p.status = 'pending'), 0)`,
    credits: sql<string>`COALESCE((SELECT SUM(cn.amount) FROM credit_notes cn WHERE cn.invoice_id = "invoices"."id" AND cn.status = 'approved'), 0)`,
  }).from(invoices).where(inArray(invoices.id, ids));

  const out = new Map<string, InvoiceLedger>();
  for (const r of rows) {
    const total = toDecimal(r.total), verified = toDecimal(r.verified), pending = toDecimal(r.pending), credits = toDecimal(r.credits);
    const outstanding = roundMoney(Decimal.max(total.minus(verified).minus(credits), 0), r.currency);
    out.set(r.id, {
      id: r.id, status: r.status, currency: r.currency, vendorId: r.vendorId, total, verified, pending, credits, outstanding,
      allocatable: Decimal.max(outstanding.minus(pending), 0),
    });
  }
  return out;
}

/** Re-derive open / partially_paid / paid from the ledger. Workflow states (draft/void/disputed) are left alone. */
export async function recomputeInvoiceStatuses(tx: DbOrTx, ids: string[]): Promise<void> {
  const ledgers = await invoiceLedgers(tx, [...new Set(ids)]);
  for (const l of ledgers.values()) {
    const next = deriveInvoiceStatus(l.status, l.total, l.outstanding);
    if (next !== l.status) {
      await tx.update(invoices).set({ status: next as typeof invoices.$inferInsert.status, updatedAt: new Date() }).where(eq(invoices.id, l.id));
    }
  }
}
