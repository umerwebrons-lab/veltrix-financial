import { sql, type SQL } from "drizzle-orm";
import { invoices } from "@/db/schema";

/**
 * Outstanding balance of an invoice row in SQL — single source of truth, mirrors
 * computeOutstandingBalance(): total − verified active allocations − approved credits, floored at 0.
 */
export const invoiceBalanceSql: SQL<string> = sql<string>`GREATEST(
  ${invoices.totalAmount}
  - COALESCE((SELECT SUM(pa.amount) FROM payment_allocations pa JOIN payments p ON p.id = pa.payment_id
              WHERE pa.invoice_id = ${invoices.id} AND pa.reversed_at IS NULL AND p.status = 'verified'), 0)
  - COALESCE((SELECT SUM(cn.amount) FROM credit_notes cn
              WHERE cn.invoice_id = ${invoices.id} AND cn.status = 'approved'), 0),
  0)`;

/** Invoices that are payable (approved, not void/disputed/draft). */
export const payableInvoiceSql = sql`${invoices.status} IN ('open', 'partially_paid')`;
