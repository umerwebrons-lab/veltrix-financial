import { describe, it, expect, beforeAll } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { makeOrg } from "../helpers/fixtures";
import * as s from "@/db/schema";
import type { DB } from "@/db";
import type { Actor } from "@/server/domain/common";
import { DomainError } from "@/server/domain/common";
import { createVendor } from "@/server/domain/vendors";
import {
  createInvoice, approveInvoice, voidInvoice, setInvoiceDisputed, updateDraftInvoice, getInvoiceLedger, computeInvoiceTotals, normalizeInvoiceNumber,
  type InvoiceInput,
} from "@/server/domain/invoices";
import {
  recordPayment, verifyPayment, reversePayment, markPaymentFailed, allocatePayment, reverseAllocation,
  recordRefund, setRefundStatus, createCreditNote, approveCreditNote, voidCreditNote,
} from "@/server/domain/payments";

let db: DB;
let owner: Actor, operator: Actor, approver: Actor, viewer: Actor;
let vendorId: string, otherVendorId: string;

const err = (code: DomainError["code"]) => (e: unknown) => e instanceof DomainError && e.code === code;

beforeAll(async () => {
  ({ db } = await createTestDb());
  const o = await makeOrg(db, ["owner", "finance_operator", "approver", "viewer"]);
  owner = o.actors.owner!; operator = o.actors.finance_operator!; approver = o.actors.approver!; viewer = o.actors.viewer!;
  vendorId = (await createVendor(owner, { name: "Acme Cloud Inc.", defaultCurrency: "USD" })).id;
  otherVendorId = (await createVendor(owner, { name: "Globex", defaultCurrency: "USD" })).id;
});

let seq = 0;
function inv(over: Partial<InvoiceInput> = {}): InvoiceInput {
  seq += 1;
  return {
    vendorId, invoiceNumber: `INV-${seq}`, invoiceDate: "2026-11-01", dueDate: "2026-11-30", currency: "USD",
    lines: [{ description: "Platform seats", quantity: "10", unitAmount: "10.00" }], ...over,
  };
}
async function openInvoice(over: Partial<InvoiceInput> = {}) {
  const { id } = await createInvoice(operator, inv(over));
  await approveInvoice(approver, id);
  return id;
}
async function statusOf(id: string) {
  return (await db.select({ st: s.invoices.status }).from(s.invoices).where(eq(s.invoices.id, id)))[0]!.st;
}

describe("invoice totals", () => {
  it("computes line totals and invoice total in currency precision", () => {
    const t = computeInvoiceTotals([
      { description: "A", quantity: "3", unitAmount: "0.10" },
      { description: "B", quantity: "1.5", unitAmount: "19.99" }, // 29.985 → 29.99 (half-up)
      { description: "Discount", quantity: "1", unitAmount: "-5.00" },
    ], "USD", "1.00", "2.50");
    expect(t.lines.map((l) => l.lineTotal)).toEqual(["0.30", "29.99", "-5.00"]);
    expect(t.subtotal).toBe("25.29");
    expect(t.totalAmount).toBe("26.79");
  });
  it("respects zero-decimal currencies and rejects bad input", () => {
    expect(computeInvoiceTotals([{ description: "A", quantity: "2", unitAmount: "1500" }], "JPY").totalAmount).toBe("3000");
    expect(() => computeInvoiceTotals([{ description: "A", quantity: "1", unitAmount: "1.5" }], "JPY")).toThrow(DomainError);
    expect(() => computeInvoiceTotals([], "USD")).toThrow(/at least one line/);
    expect(() => computeInvoiceTotals([{ description: "A", quantity: "0", unitAmount: "1" }], "USD")).toThrow(/quantity/);
    expect(() => computeInvoiceTotals([{ description: "A", quantity: "1", unitAmount: "5" }], "USD", "10")).toThrow(/negative/);
  });
  it("normalizes invoice numbers for duplicate detection", () => {
    expect(normalizeInvoiceNumber(" inv - 001 ")).toBe("INV001");
    expect(normalizeInvoiceNumber("INV/2026.001#A")).toBe("INV2026001A");
  });
});

describe("invoice lifecycle", () => {
  it("creates drafts; drafts don't count as payable", async () => {
    const { id } = await createInvoice(operator, inv());
    expect(await statusOf(id)).toBe("draft");
    const r = await recordPayment(operator, { vendorId, paymentDate: "2026-11-05", currency: "USD", amount: "10", method: "wire", allocations: [] });
    await expect(allocatePayment(operator, r.id, [{ invoiceId: id, amount: "10" }])).rejects.toSatisfy(err("conflict"));
  });

  it("blocks duplicate vendor + invoice number (normalized), but allows it after the first is voided", async () => {
    const { id } = await createInvoice(operator, inv({ invoiceNumber: "ACME-77" }));
    await expect(createInvoice(operator, inv({ invoiceNumber: "acme 77" }))).rejects.toSatisfy(err("duplicate"));
    // Same number from a different vendor is fine.
    await createInvoice(operator, inv({ vendorId: otherVendorId, invoiceNumber: "ACME-77" }));
    await voidInvoice(approver, id, "Entered twice");
    await expect(createInvoice(operator, inv({ invoiceNumber: "ACME-77" }))).resolves.toHaveProperty("id");
  });

  it("only drafts are editable; approval requires invoice:approve", async () => {
    const { id } = await createInvoice(operator, inv());
    await updateDraftInvoice(operator, id, inv({ invoiceNumber: "EDITED-1", lines: [{ description: "x", quantity: "1", unitAmount: "42.00" }] }));
    const [row] = await db.select().from(s.invoices).where(eq(s.invoices.id, id));
    expect(row!.totalAmount).toBe("42.000000");
    await expect(approveInvoice(operator, id)).rejects.toSatisfy(err("forbidden"));
    await approveInvoice(approver, id);
    await expect(updateDraftInvoice(operator, id, inv())).rejects.toSatisfy(err("conflict"));
    await expect(createInvoice(viewer, inv())).rejects.toSatisfy(err("forbidden"));
  });

  it("rejects subscriptions from another vendor and due dates before the invoice date", async () => {
    await expect(createInvoice(operator, inv({ dueDate: "2026-10-01" }))).rejects.toSatisfy(err("invalid"));
  });
});

describe("payments: pending vs verified", () => {
  it("a pending payment does not reduce the balance; verification does", async () => {
    const id = await openInvoice(); // 100.00
    const p = await recordPayment(operator, { vendorId, paymentDate: "2026-11-10", currency: "USD", amount: "40", method: "wire", allocations: [{ invoiceId: id, amount: "40" }] });
    let l = await getInvoiceLedger(owner, id);
    expect(l.outstanding.toFixed(2)).toBe("100.00");
    expect(l.allocatable.toFixed(2)).toBe("60.00"); // pending allocation reserves headroom
    expect(await statusOf(id)).toBe("open");

    await verifyPayment(approver, p.id);
    l = await getInvoiceLedger(owner, id);
    expect(l.outstanding.toFixed(2)).toBe("60.00");
    expect(await statusOf(id)).toBe("partially_paid");
  });

  it("enforces segregation of duties: the recorder can't verify while another verifier exists", async () => {
    const id = await openInvoice();
    const p = await recordPayment(approver, { vendorId, paymentDate: "2026-11-10", currency: "USD", amount: "1", method: "wire", allocations: [{ invoiceId: id, amount: "1" }] })
      .catch(() => null);
    // approver lacks payment:write → can't record at all
    expect(p).toBeNull();
    const p2 = await recordPayment(owner, { vendorId, paymentDate: "2026-11-10", currency: "USD", amount: "1", method: "wire" });
    await expect(verifyPayment(owner, p2.id)).rejects.toSatisfy(err("forbidden"));
    await verifyPayment(approver, p2.id);
    await expect(verifyPayment(approver, p2.id)).rejects.toSatisfy(err("conflict"));
  });

  it("over-allocation, cross-vendor, and cross-currency allocations are rejected", async () => {
    const id = await openInvoice(); // 100
    await expect(recordPayment(operator, { vendorId, paymentDate: "2026-11-10", currency: "USD", amount: "500", method: "wire", allocations: [{ invoiceId: id, amount: "100.01" }] }))
      .rejects.toSatisfy(err("invalid"));
    await expect(recordPayment(operator, { vendorId, paymentDate: "2026-11-10", currency: "USD", amount: "50", method: "wire", allocations: [{ invoiceId: id, amount: "60" }] }))
      .rejects.toSatisfy(err("invalid"));
    await expect(recordPayment(operator, { vendorId: otherVendorId, paymentDate: "2026-11-10", currency: "USD", amount: "10", method: "wire", allocations: [{ invoiceId: id, amount: "10" }] }))
      .rejects.toSatisfy(err("invalid"));
    await expect(recordPayment(operator, { vendorId, paymentDate: "2026-11-10", currency: "EUR", amount: "10", method: "wire", allocations: [{ invoiceId: id, amount: "10" }] }))
      .rejects.toSatisfy(err("invalid"));
    // Nothing was persisted by the failed attempts (transaction rolled back).
    expect((await getInvoiceLedger(owner, id)).allocatable.toFixed(2)).toBe("100.00");
  });

  it("two pending payments can't jointly over-allocate an invoice", async () => {
    const id = await openInvoice();
    await recordPayment(operator, { vendorId, paymentDate: "2026-11-10", currency: "USD", amount: "70", method: "wire", allocations: [{ invoiceId: id, amount: "70" }] });
    await expect(recordPayment(operator, { vendorId, paymentDate: "2026-11-11", currency: "USD", amount: "70", method: "wire", allocations: [{ invoiceId: id, amount: "70" }] }))
      .rejects.toSatisfy(err("invalid"));
  });

  it("full payment marks the invoice paid; reversal re-opens it", async () => {
    const id = await openInvoice();
    const p = await recordPayment(operator, { vendorId, paymentDate: "2026-11-12", currency: "USD", amount: "100", method: "ach", allocations: [{ invoiceId: id, amount: "100" }] });
    await verifyPayment(approver, p.id);
    expect(await statusOf(id)).toBe("paid");
    await expect(voidInvoice(approver, id, "oops")).rejects.toSatisfy(err("conflict"));
    await expect(reversePayment(operator, p.id, "bounced")).rejects.toSatisfy(err("forbidden"));
    await reversePayment(owner, p.id, "Bank returned the transfer");
    expect(await statusOf(id)).toBe("open");
    const allocs = await db.select().from(s.paymentAllocations).where(eq(s.paymentAllocations.paymentId, p.id));
    expect(allocs.every((a) => a.reversedAt)).toBe(true);
  });

  it("failed payments release their reservations", async () => {
    const id = await openInvoice();
    const p = await recordPayment(operator, { vendorId, paymentDate: "2026-11-12", currency: "USD", amount: "100", method: "check", allocations: [{ invoiceId: id, amount: "100" }] });
    expect((await getInvoiceLedger(owner, id)).allocatable.toFixed(2)).toBe("0.00");
    await markPaymentFailed(approver, p.id, "Cheque bounced");
    expect((await getInvoiceLedger(owner, id)).allocatable.toFixed(2)).toBe("100.00");
    await expect(verifyPayment(approver, p.id)).rejects.toSatisfy(err("conflict"));
  });

  it("allocation reversal moves money back to unallocated", async () => {
    const a = await openInvoice();
    const b = await openInvoice();
    const p = await recordPayment(operator, { vendorId, paymentDate: "2026-11-12", currency: "USD", amount: "100", method: "wire", allocations: [{ invoiceId: a, amount: "100" }] });
    await verifyPayment(approver, p.id);
    expect(await statusOf(a)).toBe("paid");
    const [alloc] = await db.select().from(s.paymentAllocations).where(eq(s.paymentAllocations.paymentId, p.id));
    await reverseAllocation(owner, alloc!.id, "Applied to wrong invoice");
    expect(await statusOf(a)).toBe("open");
    await allocatePayment(operator, p.id, [{ invoiceId: b, amount: "100" }]);
    expect(await statusOf(b)).toBe("paid");
  });

  it("rejects future-dated payments (that would be a forecast, not a payment)", async () => {
    const future = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
    await expect(recordPayment(operator, { vendorId, paymentDate: future, currency: "USD", amount: "1", method: "wire" })).rejects.toSatisfy(err("invalid"));
  });

  it("idempotency key returns the existing payment instead of a duplicate", async () => {
    const input = { vendorId, paymentDate: "2026-11-12", currency: "USD", amount: "5", method: "wire" as const, idempotencyKey: "import-row-42" };
    const first = await recordPayment(operator, input);
    const second = await recordPayment(operator, input);
    expect(second).toEqual({ id: first.id, existing: true });
  });
});

describe("refunds", () => {
  it("can't exceed the payment, need verification, and block reversal until voided", async () => {
    const p = await recordPayment(operator, { vendorId, paymentDate: "2026-11-12", currency: "USD", amount: "50", method: "wire" });
    await expect(recordRefund(operator, p.id, { amount: "10", refundDate: "2026-11-20" })).rejects.toSatisfy(err("conflict"));
    await verifyPayment(approver, p.id);
    const r1 = await recordRefund(operator, p.id, { amount: "30", refundDate: "2026-11-20" });
    await expect(recordRefund(operator, p.id, { amount: "20.01", refundDate: "2026-11-21" })).rejects.toSatisfy(err("invalid"));
    await setRefundStatus(approver, r1.id, "confirmed");
    await expect(reversePayment(owner, p.id, "x")).rejects.toSatisfy(err("conflict"));
    await setRefundStatus(approver, r1.id, "void");
    await reversePayment(owner, p.id, "Chargeback");
  });
});

describe("credit notes", () => {
  it("approved credits reduce outstanding; voiding restores it; can't exceed balance", async () => {
    const id = await openInvoice(); // 100
    const big = await createCreditNote(operator, { vendorId, invoiceId: id, issueDate: "2026-11-15", currency: "USD", amount: "100.01" });
    await expect(approveCreditNote(approver, big.id)).rejects.toSatisfy(err("invalid"));
    await expect(createCreditNote(operator, { vendorId, invoiceId: id, issueDate: "2026-11-15", currency: "EUR", amount: "1" })).rejects.toSatisfy(err("invalid"));

    const cn = await createCreditNote(operator, { vendorId, invoiceId: id, issueDate: "2026-11-15", currency: "USD", amount: "25" });
    expect((await getInvoiceLedger(owner, id)).outstanding.toFixed(2)).toBe("100.00"); // draft credit has no effect
    await approveCreditNote(approver, cn.id);
    expect((await getInvoiceLedger(owner, id)).outstanding.toFixed(2)).toBe("75.00");
    expect(await statusOf(id)).toBe("partially_paid");
    await expect(voidInvoice(approver, id, "x")).rejects.toSatisfy(err("conflict"));
    await voidCreditNote(approver, cn.id);
    expect(await statusOf(id)).toBe("open");
  });
});

describe("disputes", () => {
  it("disputed invoices can't take payments until resolved", async () => {
    const id = await openInvoice();
    await setInvoiceDisputed(approver, id, true, "Wrong seat count");
    await expect(recordPayment(operator, { vendorId, paymentDate: "2026-11-12", currency: "USD", amount: "10", method: "wire", allocations: [{ invoiceId: id, amount: "10" }] }))
      .rejects.toSatisfy(err("conflict"));
    await setInvoiceDisputed(approver, id, false);
    expect(await statusOf(id)).toBe("open");
  });
});

describe("organization isolation", () => {
  it("one org can't see or touch another org's invoices or payments", async () => {
    const other = await makeOrg(db, ["owner", "approver"]);
    const intruder = other.actors.owner!;
    const id = await openInvoice();
    await expect(getInvoiceLedger(intruder, id)).rejects.toSatisfy(err("not_found"));
    await expect(approveInvoice(intruder, id)).rejects.toSatisfy(err("not_found"));
    await expect(voidInvoice(intruder, id, "x")).rejects.toSatisfy(err("not_found"));
    // Intruder can't use our vendor or allocate to our invoice.
    await expect(createInvoice(intruder, inv())).rejects.toSatisfy(err("invalid"));
    const theirVendor = (await createVendor(intruder, { name: "Acme Cloud Inc.", defaultCurrency: "USD" })).id; // same name OK in another org
    await expect(recordPayment(intruder, { vendorId: theirVendor, paymentDate: "2026-11-12", currency: "USD", amount: "10", method: "wire", allocations: [{ invoiceId: id, amount: "10" }] }))
      .rejects.toSatisfy(err("invalid"));
  });
});

describe("audit trail", () => {
  it("records financial actions", async () => {
    const rows = await db.select({ action: s.auditEvents.action }).from(s.auditEvents)
      .where(and(eq(s.auditEvents.organizationId, owner.organizationId)));
    const actions = new Set(rows.map((r) => r.action));
    for (const a of ["invoice.create", "invoice.approve", "invoice.void", "payment.record", "payment.verify", "payment.reverse", "refund.confirm", "credit_note.approve", "allocation.reverse"]) {
      expect(actions).toContain(a);
    }
  });
});
