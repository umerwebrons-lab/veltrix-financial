import "server-only";
import { str, opt, bool } from "./runtime";
import type { InvoiceInput, InvoiceLineInput } from "@/server/domain/invoices";
import { DomainError } from "@/server/domain/common";
import type { PaidDetails, PaymentMethod } from "@/server/domain/payments";

/** The "Paid on / How / Paid from" fields. The service checks the values. */
export const paidDetails = (f: FormData): PaidDetails => ({ on: str(f, "paidOn"), method: str(f, "paidMethod") as PaymentMethod, account: opt(f, "paidAccount") });

/** Reads the shared invoice form (manual entry, draft editing and document review). */
export function invoiceInput(f: FormData): InvoiceInput {
  let lines: InvoiceLineInput[];
  try {
    const raw = JSON.parse(str(f, "lines") || "[]") as unknown;
    if (!Array.isArray(raw) || raw.length > 500) throw new Error();
    lines = raw.map((l) => {
      const o = l as Record<string, unknown>;
      return { description: String(o.description ?? ""), quantity: String(o.quantity ?? ""), unitAmount: String(o.unitAmount ?? "") };
    });
  } catch {
    throw new DomainError("invalid", "Invoice lines could not be read. Reload the page and try again.");
  }
  return {
    vendorId: str(f, "vendorId"), subscriptionId: opt(f, "subscriptionId"), categoryId: opt(f, "categoryId"),
    invoiceNumber: str(f, "invoiceNumber"), invoiceDate: str(f, "invoiceDate"), dueDate: opt(f, "dueDate"),
    periodStart: opt(f, "periodStart"), periodEnd: opt(f, "periodEnd"), currency: str(f, "currency"), lines,
    discountAmount: opt(f, "discountAmount"), taxAmount: opt(f, "taxAmount"), notes: opt(f, "notes"),
    paid: bool(f, "alreadyPaid") ? paidDetails(f) : null,
  };
}
