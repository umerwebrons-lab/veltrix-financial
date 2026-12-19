import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { db, type DbOrTx } from "@/db";
import { payments, paymentAllocations, refunds, invoices, vendors, memberships, creditNotes } from "@/db/schema";
import { writeAudit } from "@/lib/audit";
import { hasPermission, ROLES } from "@/lib/rbac";
import { parseAmount, toDecimal, Decimal, minorUnits } from "@/lib/money";
import { type Actor, DomainError, assertCan, auditActor, assertCurrency, assertIsoDate, clean, isUniqueViolation } from "./common";
import { invoiceLedgers, recomputeInvoiceStatuses } from "./ledger";
import { addDaysIso } from "@/lib/dates";
import { openApproval, resolveApproval } from "@/server/approvals";

export const PAYMENT_METHODS = ["bank_transfer", "card", "credit_card", "debit_card", "ach", "wire", "check", "direct_debit", "other"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export type AllocationInput = { invoiceId: string; amount: string };

const fixed = (d: Decimal, currency: string) => d.toFixed(minorUnits(currency));

function amountOrThrow(raw: string, currency: string, label = "Amount"): Decimal {
  const a = parseAmount(raw, currency);
  if (!a || a.lte(0)) throw new DomainError("invalid", `${label} must be a positive amount in ${currency}.`);
  return a;
}

/** A payment is money that has already moved. One day of slack for timezones; anything later is a forecast. */
function assertPaymentDate(date: string, label = "Payment date"): void {
  assertIsoDate(date, label);
  if (!date) throw new DomainError("invalid", `${label} is required.`);
  if (date > addDaysIso(new Date().toISOString().slice(0, 10), 1)) {
    throw new DomainError("invalid", `${label} can't be in the future. Record payments once the money has left your account.`);
  }
}

async function lockPayment(tx: DbOrTx, actor: Actor, id: string) {
  const [p] = await tx.select().from(payments).where(and(eq(payments.id, id), eq(payments.organizationId, actor.organizationId))).for("update");
  if (!p) throw new DomainError("not_found", "Payment not found.");
  return p;
}

async function activeAllocatedTotal(tx: DbOrTx, paymentId: string): Promise<Decimal> {
  const [r] = await tx.select({ s: sql<string>`COALESCE(SUM(${paymentAllocations.amount}), 0)` }).from(paymentAllocations)
    .where(and(eq(paymentAllocations.paymentId, paymentId), isNull(paymentAllocations.reversedAt)));
  return toDecimal(r?.s ?? "0");
}

/**
 * Applies allocations from a payment to invoices. Enforces: same org, same vendor, same currency,
 * invoice payable (open/partially_paid), amount ≤ invoice allocatable balance, Σ ≤ unallocated payment amount.
 */
async function applyAllocations(tx: DbOrTx, actor: Actor, payment: typeof payments.$inferSelect, allocs: AllocationInput[]) {
  if (!allocs.length) return [];
  const ids = allocs.map((a) => a.invoiceId);
  if (new Set(ids).size !== ids.length) throw new DomainError("invalid", "Each invoice can appear only once in an allocation.");
  // Lock invoices in a stable order to avoid deadlocks between concurrent allocations.
  const locked = await tx.select({ id: invoices.id }).from(invoices)
    .where(and(eq(invoices.organizationId, actor.organizationId), inArray(invoices.id, ids))).orderBy(invoices.id).for("update");
  if (locked.length !== ids.length) throw new DomainError("invalid", "One or more invoices were not found.");
  const ledgers = await invoiceLedgers(tx, ids);

  let remaining = toDecimal(payment.amount).minus(await activeAllocatedTotal(tx, payment.id));
  const rows: (typeof paymentAllocations.$inferInsert)[] = [];
  for (const a of allocs) {
    const l = ledgers.get(a.invoiceId)!;
    if (l.vendorId !== payment.vendorId) throw new DomainError("invalid", "Payments can only be applied to invoices from the same vendor.");
    if (l.currency !== payment.currencyCode) throw new DomainError("invalid", `Invoice is in ${l.currency}; this payment is in ${payment.currencyCode}. Cross-currency allocation isn't supported.`);
    if (!["open", "partially_paid"].includes(l.status)) throw new DomainError("conflict", `Invoice is ${l.status.replace("_", " ")} and can't take payments.`);
    const amt = amountOrThrow(a.amount, payment.currencyCode, "Allocation amount");
    if (amt.gt(l.allocatable)) throw new DomainError("invalid", `Allocation exceeds the invoice's remaining balance of ${fixed(l.allocatable, l.currency)} ${l.currency}.`);
    if (amt.gt(remaining)) throw new DomainError("invalid", "Allocations exceed the payment's unallocated amount.");
    remaining = remaining.minus(amt);
    rows.push({ organizationId: actor.organizationId, paymentId: payment.id, invoiceId: a.invoiceId, amount: fixed(amt, payment.currencyCode), createdBy: actor.userId });
  }
  try {
    return await tx.insert(paymentAllocations).values(rows).returning();
  } catch (e) {
    if (isUniqueViolation(e)) throw new DomainError("conflict", "This payment is already applied to that invoice. Reverse the existing allocation to change it.");
    throw e;
  }
}

export type RecordPaymentInput = {
  vendorId: string;
  paymentDate: string;
  currency: string;
  amount: string;
  method: PaymentMethod;
  reference?: string | null;
  accountNickname?: string | null;
  notes?: string | null;
  idempotencyKey?: string | null;
  allocations?: AllocationInput[];
};

/** Records a payment as PENDING. Pending payments never reduce balances until verified. */
export async function recordPayment(actor: Actor, input: RecordPaymentInput): Promise<{ id: string; existing: boolean }> {
  assertCan(actor, "payment:write");
  const currency = assertCurrency(input.currency);
  const amount = amountOrThrow(input.amount, currency);
  assertPaymentDate(input.paymentDate);
  if (!PAYMENT_METHODS.includes(input.method)) throw new DomainError("invalid", "Choose a payment method.");
  const key = clean(input.idempotencyKey, 120);

  if (key) {
    const [existing] = await db.select({ id: payments.id }).from(payments)
      .where(and(eq(payments.organizationId, actor.organizationId), eq(payments.idempotencyKey, key)));
    if (existing) return { id: existing.id, existing: true };
  }
  try {
    return await db.transaction(async (tx) => {
      const [v] = await tx.select({ id: vendors.id, name: vendors.name }).from(vendors).where(and(eq(vendors.id, input.vendorId), eq(vendors.organizationId, actor.organizationId)));
      if (!v) throw new DomainError("invalid", "Vendor not found.");
      const [p] = await tx.insert(payments).values({
        organizationId: actor.organizationId, vendorId: input.vendorId, paymentDate: input.paymentDate, currencyCode: currency,
        amount: fixed(amount, currency), method: input.method, reference: clean(input.reference, 200), accountNickname: clean(input.accountNickname, 80),
        notes: clean(input.notes, 4000), idempotencyKey: key, status: "pending", createdBy: actor.userId,
      }).returning();
      const allocs = await applyAllocations(tx, actor, p!, input.allocations ?? []);
      await writeAudit(tx, auditActor(actor), { action: "payment.record", resourceType: "payment", resourceId: p!.id, after: { ...p, allocations: allocs } });
      await openApproval(tx, {
        organizationId: actor.organizationId, type: "payment_verification", resourceId: p!.id, title: `Payment to ${v.name}`,
        amount: p!.amount, currencyCode: currency, requestedBy: actor.userId,
      });
      return { id: p!.id, existing: false };
    });
  } catch (e) {
    if (key && isUniqueViolation(e)) {
      const [existing] = await db.select({ id: payments.id }).from(payments)
        .where(and(eq(payments.organizationId, actor.organizationId), eq(payments.idempotencyKey, key)));
      if (existing) return { id: existing.id, existing: true };
    }
    throw e;
  }
}

/* ───────────────── Invoices that were already paid ───────────────── */

export type PaidDetails = { on: string; method: PaymentMethod; account?: string | null };

export function checkPaidDetails(p: PaidDetails): { paidOn: string; paidMethod: PaymentMethod; paidAccount: string | null } {
  assertPaymentDate(p.on, "Paid on");
  if (!PAYMENT_METHODS.includes(p.method)) throw new DomainError("invalid", "Choose how the invoice was paid.");
  return { paidOn: p.on, paidMethod: p.method, paidAccount: clean(p.account, 80) };
}

/**
 * Records the payment behind an invoice that was already paid when it was entered: verified at once, for
 * whatever is still owed. Only under the organization's "invoices arrive paid" rule (callers check it), which
 * replaces the separate verification step. The caller holds the invoice row lock. Null = nothing was owed.
 */
export async function settleInvoiceTx(tx: DbOrTx, actor: Actor, invoiceId: string, details: PaidDetails): Promise<string | null> {
  assertCan(actor, "payment:verify");
  const d = checkPaidDetails(details);
  const l = (await invoiceLedgers(tx, [invoiceId])).get(invoiceId)!;
  if (l.allocatable.lte(0)) return null;
  const amount = fixed(l.allocatable, l.currency);
  const [p] = await tx.insert(payments).values({
    organizationId: actor.organizationId, vendorId: l.vendorId, paymentDate: d.paidOn, currencyCode: l.currency, amount, method: d.paidMethod,
    accountNickname: d.paidAccount, status: "verified", verifiedBy: actor.userId, verifiedAt: new Date(),
    verificationNote: "Recorded with the invoice, which was already paid.", settlesInvoiceId: invoiceId, createdBy: actor.userId,
  }).returning();
  const allocations = await applyAllocations(tx, actor, p!, [{ invoiceId, amount }]);
  await recomputeInvoiceStatuses(tx, [invoiceId]);
  await writeAudit(tx, auditActor(actor), { action: "payment.record", resourceType: "payment", resourceId: p!.id, after: { ...p, allocations, basis: "invoice_arrived_paid" } });
  return p!.id;
}

/** Undoes settleInvoiceTx when its invoice is voided. A payment that now also covers other invoices is left alone. */
export async function reverseSettlementTx(tx: DbOrTx, actor: Actor, invoiceId: string, reason: string): Promise<void> {
  const [p] = await tx.select().from(payments)
    .where(and(eq(payments.organizationId, actor.organizationId), eq(payments.settlesInvoiceId, invoiceId), eq(payments.status, "verified"))).for("update");
  if (!p) return;
  const [elsewhere] = await tx.select({ id: paymentAllocations.id }).from(paymentAllocations)
    .where(and(eq(paymentAllocations.paymentId, p.id), isNull(paymentAllocations.reversedAt), ne(paymentAllocations.invoiceId, invoiceId))).limit(1);
  if (elsewhere) return;
  if (!hasPermission(actor.role, "payment:reverse")) {
    throw new DomainError("forbidden", "This invoice is paid, and voiding it also reverses the payment. Ask a finance admin or owner.");
  }
  await reversePaymentTx(tx, actor, p, reason);
}

/** Adds allocations to a pending or verified payment. */
export async function allocatePayment(actor: Actor, paymentId: string, allocs: AllocationInput[]): Promise<void> {
  assertCan(actor, "payment:write");
  if (!allocs.length) throw new DomainError("invalid", "Choose at least one invoice.");
  await db.transaction(async (tx) => {
    const p = await lockPayment(tx, actor, paymentId);
    if (!["pending", "verified"].includes(p.status)) throw new DomainError("conflict", `A ${p.status} payment can't be allocated.`);
    const rows = await applyAllocations(tx, actor, p, allocs);
    if (p.status === "verified") await recomputeInvoiceStatuses(tx, rows.map((r) => r.invoiceId));
    await writeAudit(tx, auditActor(actor), { action: "payment.allocate", resourceType: "payment", resourceId: paymentId, after: { allocations: rows } });
  });
}

/**
 * Segregation of duties: the person who recorded a payment can't verify it — unless they are the
 * only active member allowed to verify (small teams), which is recorded in the audit log.
 */
export async function canSelfVerify(tx: DbOrTx, organizationId: string, userId: string): Promise<boolean> {
  const verifierRoles = ROLES.filter((r) => hasPermission(r, "payment:verify"));
  const rows = await tx.select({ userId: memberships.userId }).from(memberships)
    .where(and(eq(memberships.organizationId, organizationId), eq(memberships.status, "active"), inArray(memberships.role, verifierRoles), ne(memberships.userId, userId)));
  return rows.length === 0;
}

export async function verifyPayment(actor: Actor, paymentId: string, noteRaw?: string | null): Promise<void> {
  assertCan(actor, "payment:verify");
  await db.transaction(async (tx) => {
    const p = await lockPayment(tx, actor, paymentId);
    if (p.status !== "pending") throw new DomainError("conflict", `Only pending payments can be verified; this one is ${p.status}.`);
    let selfVerified = false;
    if (p.createdBy === actor.userId) {
      if (!(await canSelfVerify(tx, actor.organizationId, actor.userId))) {
        throw new DomainError("forbidden", "Someone else must verify a payment you recorded.");
      }
      selfVerified = true;
    }
    const note = clean(noteRaw, 1000);
    await tx.update(payments).set({ status: "verified", verifiedBy: actor.userId, verifiedAt: new Date(), verificationNote: note, updatedAt: new Date() })
      .where(eq(payments.id, paymentId));
    const allocs = await tx.select({ invoiceId: paymentAllocations.invoiceId }).from(paymentAllocations)
      .where(and(eq(paymentAllocations.paymentId, paymentId), isNull(paymentAllocations.reversedAt)));
    await recomputeInvoiceStatuses(tx, allocs.map((a) => a.invoiceId));
    await writeAudit(tx, auditActor(actor), {
      action: "payment.verify", resourceType: "payment", resourceId: paymentId,
      before: { status: "pending" }, after: { status: "verified", note, selfVerified },
    });
    await resolveApproval(tx, { organizationId: actor.organizationId, type: "payment_verification", resourceId: paymentId, status: "approved", by: actor.userId, note, href: `/payments/${paymentId}` });
  });
}

async function reverseAllAllocations(tx: DbOrTx, actor: Actor, paymentId: string, reason: string) {
  const rows = await tx.update(paymentAllocations).set({ reversedAt: new Date(), reversedBy: actor.userId, reversalReason: reason })
    .where(and(eq(paymentAllocations.paymentId, paymentId), isNull(paymentAllocations.reversedAt))).returning({ invoiceId: paymentAllocations.invoiceId });
  await recomputeInvoiceStatuses(tx, rows.map((r) => r.invoiceId));
  return rows.length;
}

/** A pending payment that never cleared. Its allocations are released. */
export async function markPaymentFailed(actor: Actor, paymentId: string, reasonRaw: string): Promise<void> {
  assertCan(actor, "payment:verify");
  const reason = clean(reasonRaw, 500);
  if (!reason) throw new DomainError("invalid", "Give a reason.");
  await db.transaction(async (tx) => {
    const p = await lockPayment(tx, actor, paymentId);
    if (p.status !== "pending") throw new DomainError("conflict", "Only pending payments can be marked as failed.");
    await tx.update(payments).set({ status: "failed", reversalReason: reason, updatedAt: new Date() }).where(eq(payments.id, paymentId));
    const released = await reverseAllAllocations(tx, actor, paymentId, `Payment failed: ${reason}`);
    await writeAudit(tx, auditActor(actor), { action: "payment.fail", resourceType: "payment", resourceId: paymentId, before: { status: "pending" }, after: { status: "failed", reason, released } });
    await resolveApproval(tx, { organizationId: actor.organizationId, type: "payment_verification", resourceId: paymentId, status: "rejected", by: actor.userId, note: reason, href: `/payments/${paymentId}` });
  });
}

async function reversePaymentTx(tx: DbOrTx, actor: Actor, p: typeof payments.$inferSelect, reason: string): Promise<void> {
  const [r] = await tx.select({ n: sql<number>`COUNT(*)`.mapWith(Number) }).from(refunds)
    .where(and(eq(refunds.paymentId, p.id), ne(refunds.status, "void")));
  if ((r?.n ?? 0) > 0) throw new DomainError("conflict", "This payment has refunds recorded. Void them before reversing the payment.");
  await tx.update(payments).set({ status: "reversed", reversedBy: actor.userId, reversedAt: new Date(), reversalReason: reason, updatedAt: new Date() })
    .where(eq(payments.id, p.id));
  const released = await reverseAllAllocations(tx, actor, p.id, `Payment reversed: ${reason}`);
  await writeAudit(tx, auditActor(actor), { action: "payment.reverse", resourceType: "payment", resourceId: p.id, before: { status: "verified" }, after: { status: "reversed", reason, released } });
}

/** Reverses a verified payment (bounce, chargeback, error). Invoice balances re-open. */
export async function reversePayment(actor: Actor, paymentId: string, reasonRaw: string): Promise<void> {
  assertCan(actor, "payment:reverse");
  const reason = clean(reasonRaw, 500);
  if (!reason) throw new DomainError("invalid", "Give a reason for the reversal.");
  await db.transaction(async (tx) => {
    const p = await lockPayment(tx, actor, paymentId);
    if (p.status !== "verified") throw new DomainError("conflict", "Only verified payments can be reversed.");
    await reversePaymentTx(tx, actor, p, reason);
  });
}

/** Reverses one allocation (e.g. applied to the wrong invoice). The payment amount becomes unallocated again. */
export async function reverseAllocation(actor: Actor, allocationId: string, reasonRaw: string): Promise<void> {
  assertCan(actor, "payment:reverse");
  const reason = clean(reasonRaw, 500);
  if (!reason) throw new DomainError("invalid", "Give a reason.");
  await db.transaction(async (tx) => {
    const [a] = await tx.select().from(paymentAllocations)
      .where(and(eq(paymentAllocations.id, allocationId), eq(paymentAllocations.organizationId, actor.organizationId))).for("update");
    if (!a) throw new DomainError("not_found", "Allocation not found.");
    if (a.reversedAt) throw new DomainError("conflict", "This allocation is already reversed.");
    await tx.update(paymentAllocations).set({ reversedAt: new Date(), reversedBy: actor.userId, reversalReason: reason }).where(eq(paymentAllocations.id, allocationId));
    await recomputeInvoiceStatuses(tx, [a.invoiceId]);
    await writeAudit(tx, auditActor(actor), { action: "allocation.reverse", resourceType: "payment", resourceId: a.paymentId, before: a, after: { reason } });
  });
}

/* ───────────────────────────── Refunds ───────────────────────────── */

export async function recordRefund(actor: Actor, paymentId: string, input: { amount: string; refundDate: string; reason?: string | null }): Promise<{ id: string }> {
  assertCan(actor, "payment:write");
  assertIsoDate(input.refundDate, "Refund date");
  if (!input.refundDate) throw new DomainError("invalid", "Refund date is required.");
  return db.transaction(async (tx) => {
    const p = await lockPayment(tx, actor, paymentId);
    if (p.status !== "verified") throw new DomainError("conflict", "Refunds can only be recorded against verified payments.");
    const amount = amountOrThrow(input.amount, p.currencyCode, "Refund amount");
    const [r] = await tx.select({ s: sql<string>`COALESCE(SUM(${refunds.amount}), 0)` }).from(refunds)
      .where(and(eq(refunds.paymentId, paymentId), ne(refunds.status, "void")));
    const available = toDecimal(p.amount).minus(toDecimal(r?.s ?? "0"));
    if (amount.gt(available)) throw new DomainError("invalid", `Refunds can't exceed the payment. At most ${fixed(available, p.currencyCode)} ${p.currencyCode} remains.`);
    const [row] = await tx.insert(refunds).values({
      organizationId: actor.organizationId, paymentId, amount: fixed(amount, p.currencyCode), currencyCode: p.currencyCode,
      refundDate: input.refundDate, reason: clean(input.reason, 500), status: "pending", createdBy: actor.userId,
    }).returning();
    await writeAudit(tx, auditActor(actor), { action: "refund.record", resourceType: "refund", resourceId: row!.id, after: row });
    return { id: row!.id };
  });
}

export async function setRefundStatus(actor: Actor, refundId: string, next: "confirmed" | "void"): Promise<void> {
  assertCan(actor, "payment:verify");
  await db.transaction(async (tx) => {
    const [r] = await tx.select().from(refunds).where(and(eq(refunds.id, refundId), eq(refunds.organizationId, actor.organizationId))).for("update");
    if (!r) throw new DomainError("not_found", "Refund not found.");
    if (r.status === "void") throw new DomainError("conflict", "This refund is void.");
    if (next === "confirmed" && r.status !== "pending") throw new DomainError("conflict", "Only pending refunds can be confirmed.");
    if (next === "confirmed" && r.createdBy === actor.userId && !(await canSelfVerify(tx, actor.organizationId, actor.userId))) {
      throw new DomainError("forbidden", "Someone else must confirm a refund you recorded.");
    }
    await tx.update(refunds).set(next === "confirmed" ? { status: "confirmed", confirmedBy: actor.userId, confirmedAt: new Date() } : { status: "void" })
      .where(eq(refunds.id, refundId));
    await writeAudit(tx, auditActor(actor), { action: `refund.${next === "confirmed" ? "confirm" : "void"}`, resourceType: "refund", resourceId: refundId, before: { status: r.status }, after: { status: next } });
  });
}

/* ─────────────────────────── Credit notes ─────────────────────────── */

export async function createCreditNote(actor: Actor, input: {
  vendorId: string; invoiceId?: string | null; creditNumber?: string | null; issueDate: string; currency: string; amount: string; reason?: string | null;
}): Promise<{ id: string }> {
  assertCan(actor, "invoice:write");
  const currency = assertCurrency(input.currency);
  const amount = amountOrThrow(input.amount, currency, "Credit amount");
  assertIsoDate(input.issueDate, "Issue date");
  if (!input.issueDate) throw new DomainError("invalid", "Issue date is required.");
  return db.transaction(async (tx) => {
    const [v] = await tx.select({ id: vendors.id }).from(vendors).where(and(eq(vendors.id, input.vendorId), eq(vendors.organizationId, actor.organizationId)));
    if (!v) throw new DomainError("invalid", "Vendor not found.");
    if (input.invoiceId) {
      const [inv] = await tx.select({ vendorId: invoices.vendorId, currency: invoices.currencyCode }).from(invoices)
        .where(and(eq(invoices.id, input.invoiceId), eq(invoices.organizationId, actor.organizationId)));
      if (!inv) throw new DomainError("invalid", "Invoice not found.");
      if (inv.vendorId !== input.vendorId) throw new DomainError("invalid", "That invoice belongs to a different vendor.");
      if (inv.currency !== currency) throw new DomainError("invalid", `Credit must be in the invoice currency (${inv.currency}).`);
    }
    const [row] = await tx.insert(creditNotes).values({
      organizationId: actor.organizationId, vendorId: input.vendorId, invoiceId: input.invoiceId ?? null, creditNumber: clean(input.creditNumber, 100),
      issueDate: input.issueDate, currencyCode: currency, amount: fixed(amount, currency), reason: clean(input.reason, 500), status: "draft", createdBy: actor.userId,
    }).returning();
    await writeAudit(tx, auditActor(actor), { action: "credit_note.create", resourceType: "credit_note", resourceId: row!.id, after: row });
    return { id: row!.id };
  });
}

/** Approving a credit note linked to an invoice reduces that invoice's outstanding balance. */
export async function approveCreditNote(actor: Actor, id: string): Promise<void> {
  assertCan(actor, "invoice:approve");
  await db.transaction(async (tx) => {
    const [cn] = await tx.select().from(creditNotes).where(and(eq(creditNotes.id, id), eq(creditNotes.organizationId, actor.organizationId))).for("update");
    if (!cn) throw new DomainError("not_found", "Credit note not found.");
    if (cn.status !== "draft") throw new DomainError("conflict", "Only draft credit notes can be approved.");
    if (cn.invoiceId) {
      await tx.select({ id: invoices.id }).from(invoices).where(eq(invoices.id, cn.invoiceId)).for("update");
      const l = (await invoiceLedgers(tx, [cn.invoiceId])).get(cn.invoiceId)!;
      if (["void", "draft"].includes(l.status)) throw new DomainError("conflict", `Can't apply a credit to a ${l.status} invoice.`);
      if (toDecimal(cn.amount).gt(l.allocatable)) {
        throw new DomainError("invalid", `Credit exceeds the invoice's remaining balance of ${fixed(l.allocatable, l.currency)} ${l.currency}.`);
      }
    }
    await tx.update(creditNotes).set({ status: "approved", approvedBy: actor.userId, approvedAt: new Date() }).where(eq(creditNotes.id, id));
    if (cn.invoiceId) await recomputeInvoiceStatuses(tx, [cn.invoiceId]);
    await writeAudit(tx, auditActor(actor), { action: "credit_note.approve", resourceType: "credit_note", resourceId: id, before: { status: "draft" }, after: { status: "approved" } });
  });
}

export async function voidCreditNote(actor: Actor, id: string): Promise<void> {
  assertCan(actor, "invoice:approve");
  await db.transaction(async (tx) => {
    const [cn] = await tx.select().from(creditNotes).where(and(eq(creditNotes.id, id), eq(creditNotes.organizationId, actor.organizationId))).for("update");
    if (!cn) throw new DomainError("not_found", "Credit note not found.");
    if (cn.status === "void") throw new DomainError("conflict", "Already void.");
    await tx.update(creditNotes).set({ status: "void" }).where(eq(creditNotes.id, id));
    if (cn.invoiceId && cn.status === "approved") await recomputeInvoiceStatuses(tx, [cn.invoiceId]);
    await writeAudit(tx, auditActor(actor), { action: "credit_note.void", resourceType: "credit_note", resourceId: id, before: { status: cn.status }, after: { status: "void" } });
  });
}
