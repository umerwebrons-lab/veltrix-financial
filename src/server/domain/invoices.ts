import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { db, type DbOrTx, type Tx } from "@/db";
import { invoices, invoiceLines, vendors, subscriptions, paymentAllocations, payments, creditNotes, documents } from "@/db/schema";
import { writeAudit } from "@/lib/audit";
import { hasPermission } from "@/lib/rbac";
import { moneyString, parseAmount, toDecimal, Decimal, roundMoney, minorUnits } from "@/lib/money";
import { type Actor, DomainError, assertCan, auditActor, assertCurrency, assertIsoDate, clean, isUniqueViolation } from "./common";
import { assertReference } from "./reference";
import { invoiceLedgers, recomputeInvoiceStatuses } from "./ledger";
import { checkPaidDetails, reverseSettlementTx, settleInvoiceTx, type PaidDetails } from "./payments";
import { invoicesArrivePaid } from "./settings";
import { openApproval, refreshApproval, resolveApproval } from "@/server/approvals";
import { linkInvoiceToRenewal, unlinkInvoiceFromRenewal } from "@/server/renewals/sync";

/** Uppercase, strip whitespace and common separators: "inv-001", "INV 001" and "INV/001" are the same invoice. */
export const normalizeInvoiceNumber = (n: string) => n.normalize("NFKC").toUpperCase().replace(/[\s\-_/.#]+/g, "");

export type InvoiceLineInput = { description: string; quantity: string; unitAmount: string; periodStart?: string | null; periodEnd?: string | null };
export type InvoiceInput = {
  vendorId: string;
  subscriptionId?: string | null;
  categoryId?: string | null;
  invoiceNumber: string;
  invoiceDate: string;
  dueDate?: string | null;
  periodStart?: string | null;
  periodEnd?: string | null;
  currency: string;
  lines: InvoiceLineInput[];
  discountAmount?: string | null;
  taxAmount?: string | null;
  notes?: string | null;
  documentId?: string | null;
  /** Set when the invoice was already paid. Needs the organization's "invoices arrive paid" rule. */
  paid?: PaidDetails | null;
};

/** Pure computation of line totals and invoice totals (rounded to currency minor units). */
export function computeInvoiceTotals(lines: InvoiceLineInput[], currency: string, discountRaw?: string | null, taxRaw?: string | null) {
  if (!lines.length) throw new DomainError("invalid", "Add at least one line.");
  if (lines.length > 500) throw new DomainError("invalid", "An invoice can have at most 500 lines.");
  const computed = lines.map((l, i) => {
    const description = clean(l.description, 500);
    if (!description) throw new DomainError("invalid", `Line ${i + 1}: description is required.`);
    const qty = l.quantity.trim().replace(/,/g, "");
    if (!/^\d{1,10}(\.\d{1,4})?$/.test(qty) || toDecimal(qty).lte(0)) throw new DomainError("invalid", `Line ${i + 1}: quantity must be a positive number.`);
    // Unit amounts may be negative (discount lines) but must respect currency scale.
    const unitRaw = l.unitAmount.trim().replace(/,/g, "");
    const neg = unitRaw.startsWith("-");
    const unit = parseAmount(neg ? unitRaw.slice(1) : unitRaw, currency);
    if (!unit) throw new DomainError("invalid", `Line ${i + 1}: enter a valid unit amount in ${currency}.`);
    const unitSigned = neg ? unit.neg() : unit;
    assertIsoDate(l.periodStart, `Line ${i + 1} period start`);
    assertIsoDate(l.periodEnd, `Line ${i + 1} period end`);
    return {
      description, quantity: qty, unitAmount: moneyString(unitSigned, currency),
      lineTotal: roundMoney(unitSigned.mul(qty), currency), periodStart: l.periodStart ?? null, periodEnd: l.periodEnd ?? null,
    };
  });
  const subtotal = computed.reduce((s, l) => s.plus(l.lineTotal), new Decimal(0));
  const discount = discountRaw ? parseAmount(discountRaw, currency) : new Decimal(0);
  const tax = taxRaw ? parseAmount(taxRaw, currency) : new Decimal(0);
  if (!discount || !tax) throw new DomainError("invalid", `Discount and tax must be valid amounts in ${currency}.`);
  const total = subtotal.minus(discount).plus(tax);
  if (total.lt(0)) throw new DomainError("invalid", "Invoice total can't be negative. Record a credit note instead.");
  const f = (d: Decimal) => d.toFixed(minorUnits(currency));
  return {
    lines: computed.map((l) => ({ ...l, lineTotal: f(l.lineTotal) })),
    subtotal: f(subtotal), discountAmount: f(discount), taxAmount: f(tax), totalAmount: f(roundMoney(total, currency)),
  };
}

async function validateInvoice(tx: DbOrTx, actor: Actor, input: InvoiceInput) {
  const org = actor.organizationId;
  const currency = assertCurrency(input.currency);
  const number = clean(input.invoiceNumber, 100);
  if (!number) throw new DomainError("invalid", "Invoice number is required.");
  assertIsoDate(input.invoiceDate, "Invoice date");
  if (!input.invoiceDate) throw new DomainError("invalid", "Invoice date is required.");
  assertIsoDate(input.dueDate, "Due date");
  assertIsoDate(input.periodStart, "Period start");
  assertIsoDate(input.periodEnd, "Period end");
  if (input.dueDate && input.dueDate < input.invoiceDate) throw new DomainError("invalid", "Due date can't be before the invoice date.");
  if (input.periodStart && input.periodEnd && input.periodEnd < input.periodStart) throw new DomainError("invalid", "Billing period end must be after its start.");

  const [vendor] = await tx.select({ id: vendors.id }).from(vendors).where(and(eq(vendors.id, input.vendorId), eq(vendors.organizationId, org)));
  if (!vendor) throw new DomainError("invalid", "Vendor not found.");
  if (input.subscriptionId) {
    const [sub] = await tx.select({ vendorId: subscriptions.vendorId }).from(subscriptions)
      .where(and(eq(subscriptions.id, input.subscriptionId), eq(subscriptions.organizationId, org)));
    if (!sub) throw new DomainError("invalid", "Subscription not found.");
    if (sub.vendorId !== input.vendorId) throw new DomainError("invalid", "That subscription belongs to a different vendor.");
  }
  await assertReference(org, "category", input.categoryId, tx);
  const totals = computeInvoiceTotals(input.lines, currency, input.discountAmount, input.taxAmount);
  return { currency, number, normalized: normalizeInvoiceNumber(number), totals };
}

async function paidColumns(tx: DbOrTx, actor: Actor, paid: PaidDetails | null | undefined) {
  if (!paid) return { paidOn: null, paidMethod: null, paidAccount: null };
  if (!(await invoicesArrivePaid(tx, actor.organizationId))) {
    throw new DomainError("conflict", "Your organization records payments separately from invoices. Reload the page and try again.");
  }
  return checkPaidDetails(paid);
}

/** Finds a live (non-void) invoice with the same vendor + number. */
export async function findDuplicateInvoice(tx: DbOrTx, org: string, vendorId: string, invoiceNumber: string, exceptId?: string) {
  const [dup] = await tx.select({ id: invoices.id, invoiceNumber: invoices.invoiceNumber, status: invoices.status }).from(invoices)
    .where(and(eq(invoices.organizationId, org), eq(invoices.vendorId, vendorId), eq(invoices.normalizedNumber, normalizeInvoiceNumber(invoiceNumber)),
      ne(invoices.status, "void"), exceptId ? ne(invoices.id, exceptId) : undefined)).limit(1);
  return dup ?? null;
}

/** Inserts a draft invoice inside an existing transaction (shared by manual entry and document review). */
export async function insertInvoiceTx(tx: Tx, actor: Actor, input: InvoiceInput, source: "manual" | "document"): Promise<{ id: string }> {
  const v = await validateInvoice(tx, actor, input);
  const dup = await findDuplicateInvoice(tx, actor.organizationId, input.vendorId, v.number);
  if (dup) throw new DomainError("duplicate", `Invoice ${dup.invoiceNumber} from this vendor is already recorded.`, { invoiceId: dup.id });
  const paid = await paidColumns(tx, actor, input.paid);
  const [inv] = await tx.insert(invoices).values({
    organizationId: actor.organizationId, vendorId: input.vendorId, subscriptionId: input.subscriptionId ?? null,
    categoryId: input.categoryId ?? null, invoiceNumber: v.number, normalizedNumber: v.normalized,
    invoiceDate: input.invoiceDate, dueDate: input.dueDate ?? null, periodStart: input.periodStart ?? null, periodEnd: input.periodEnd ?? null,
    currencyCode: v.currency, subtotal: v.totals.subtotal, discountAmount: v.totals.discountAmount, taxAmount: v.totals.taxAmount,
    totalAmount: v.totals.totalAmount, status: "draft", source, documentId: input.documentId ?? null,
    notes: clean(input.notes, 4000), createdBy: actor.userId, ...paid,
  }).returning();
  await tx.insert(invoiceLines).values(v.totals.lines.map((l, i) => ({ organizationId: actor.organizationId, invoiceId: inv!.id, sortOrder: i, ...l })));
  await writeAudit(tx, auditActor(actor), { action: "invoice.create", resourceType: "invoice", resourceId: inv!.id, after: { ...inv, lines: v.totals.lines } });
  return { id: inv!.id };
}

export async function createInvoice(actor: Actor, input: InvoiceInput): Promise<{ id: string }> {
  assertCan(actor, "invoice:write");
  if (input.documentId) throw new DomainError("invalid", "Create invoices from documents on the document's review page.");
  try {
    return await db.transaction(async (tx) => {
      const { id } = await insertInvoiceTx(tx, actor, input, "manual");
      if (input.paid) await finishPaidInvoiceTx(tx, actor, id);
      return { id };
    });
  } catch (e) {
    if (isUniqueViolation(e, "invoices_dup_uq")) throw new DomainError("duplicate", "This invoice number is already recorded for this vendor.");
    throw e;
  }
}

async function lockInvoice(tx: DbOrTx, actor: Actor, id: string) {
  const [inv] = await tx.select().from(invoices).where(and(eq(invoices.id, id), eq(invoices.organizationId, actor.organizationId))).for("update");
  if (!inv) throw new DomainError("not_found", "Invoice not found.");
  return inv;
}

/**
 * An already-paid invoice has nothing left to wait for. If the person entering it may approve invoices, it's
 * approved and paid in the same step; otherwise it goes straight to the people who can.
 */
export async function finishPaidInvoiceTx(tx: Tx, actor: Actor, id: string): Promise<void> {
  const inv = await lockInvoice(tx, actor, id);
  if (hasPermission(actor.role, "invoice:approve") && hasPermission(actor.role, "payment:verify")) await approveInvoiceTx(tx, actor, inv);
  else await requestApprovalTx(tx, actor, inv);
}

/** Drafts are fully editable; once approved, an invoice can only be voided and re-entered. */
export async function updateDraftInvoice(actor: Actor, id: string, input: InvoiceInput): Promise<void> {
  assertCan(actor, "invoice:write");
  try {
    await db.transaction(async (tx) => {
      const before = await lockInvoice(tx, actor, id);
      if (before.status !== "draft") throw new DomainError("conflict", "Only draft invoices can be edited. Void it and enter a corrected invoice instead.");
      const v = await validateInvoice(tx, actor, input);
      const dup = await findDuplicateInvoice(tx, actor.organizationId, input.vendorId, v.number, id);
      if (dup) throw new DomainError("duplicate", `Invoice ${dup.invoiceNumber} from this vendor is already recorded.`, { invoiceId: dup.id });
      const paid = await paidColumns(tx, actor, input.paid);
      const [after] = await tx.update(invoices).set({
        ...paid, vendorId: input.vendorId, subscriptionId: input.subscriptionId ?? null, categoryId: input.categoryId ?? null,
        invoiceNumber: v.number, normalizedNumber: v.normalized, invoiceDate: input.invoiceDate, dueDate: input.dueDate ?? null,
        periodStart: input.periodStart ?? null, periodEnd: input.periodEnd ?? null, currencyCode: v.currency,
        subtotal: v.totals.subtotal, discountAmount: v.totals.discountAmount, taxAmount: v.totals.taxAmount, totalAmount: v.totals.totalAmount,
        notes: clean(input.notes, 4000), updatedAt: new Date(),
      }).where(eq(invoices.id, id)).returning();
      await tx.delete(invoiceLines).where(eq(invoiceLines.invoiceId, id));
      await tx.insert(invoiceLines).values(v.totals.lines.map((l, i) => ({ organizationId: actor.organizationId, invoiceId: id, sortOrder: i, ...l })));
      await writeAudit(tx, auditActor(actor), { action: "invoice.update", resourceType: "invoice", resourceId: id, before, after: { ...after, lines: v.totals.lines } });
      await refreshApproval(tx, { organizationId: actor.organizationId, type: "invoice_approval", resourceId: id, ...(await approvalText(tx, after!)) });
      if (input.paid) await finishPaidInvoiceTx(tx, actor, id);
    });
  } catch (e) {
    if (isUniqueViolation(e, "invoices_dup_uq")) throw new DomainError("duplicate", "This invoice number is already recorded for this vendor.");
    throw e;
  }
}

async function approvalText(tx: DbOrTx, inv: typeof invoices.$inferSelect) {
  const [v] = await tx.select({ name: vendors.name }).from(vendors).where(eq(vendors.id, inv.vendorId));
  return { title: `Invoice ${inv.invoiceNumber} from ${v?.name ?? "unknown vendor"}`, amount: inv.totalAmount, currencyCode: inv.currencyCode };
}

async function requestApprovalTx(tx: DbOrTx, actor: Actor, inv: typeof invoices.$inferSelect): Promise<boolean> {
  const opened = await openApproval(tx, { organizationId: actor.organizationId, type: "invoice_approval", resourceId: inv.id, ...(await approvalText(tx, inv)), requestedBy: actor.userId });
  if (!opened) return false;
  await writeAudit(tx, auditActor(actor), { action: "invoice.request_approval", resourceType: "invoice", resourceId: inv.id });
  return true;
}

/** Puts a draft in the approval queue and tells the approvers. */
export async function requestInvoiceApproval(actor: Actor, id: string): Promise<void> {
  assertCan(actor, "invoice:write");
  await db.transaction(async (tx) => {
    const inv = await lockInvoice(tx, actor, id);
    if (inv.status !== "draft") throw new DomainError("conflict", "Only draft invoices need approval.");
    if (!(await requestApprovalTx(tx, actor, inv))) throw new DomainError("conflict", "Approval has already been requested.");
  });
}

/** Sends a draft back to whoever asked for approval. The invoice stays a draft and can be corrected. */
export async function rejectInvoiceApproval(actor: Actor, id: string, reasonRaw: string): Promise<void> {
  assertCan(actor, "invoice:approve");
  const reason = clean(reasonRaw, 500);
  if (!reason) throw new DomainError("invalid", "Say what needs to change.");
  await db.transaction(async (tx) => {
    await lockInvoice(tx, actor, id);
    const closed = await resolveApproval(tx, { organizationId: actor.organizationId, type: "invoice_approval", resourceId: id, status: "rejected", by: actor.userId, note: reason, href: `/invoices/${id}` });
    if (!closed) throw new DomainError("conflict", "This request has already been decided.");
    await writeAudit(tx, auditActor(actor), { action: "invoice.reject_approval", resourceType: "invoice", resourceId: id, after: { reason } });
  });
}

/** Approves a draft and, if it was already paid, records that payment with it. Returns whether a payment was recorded. */
async function approveInvoiceTx(tx: Tx, actor: Actor, inv: typeof invoices.$inferSelect, noteRaw?: string | null): Promise<boolean> {
  if (inv.status !== "draft") throw new DomainError("conflict", "Only draft invoices can be approved.");
  const id = inv.id;
  await tx.update(invoices).set({ status: "open", approvedBy: actor.userId, approvedAt: new Date(), updatedAt: new Date() }).where(eq(invoices.id, id));
  await recomputeInvoiceStatuses(tx, [id]); // approved credits may already cover it
  await writeAudit(tx, auditActor(actor), { action: "invoice.approve", resourceType: "invoice", resourceId: id, before: { status: "draft" }, after: { status: "open" } });
  await resolveApproval(tx, { organizationId: actor.organizationId, type: "invoice_approval", resourceId: id, status: "approved", by: actor.userId, note: clean(noteRaw, 500), href: `/invoices/${id}` });
  await linkInvoiceToRenewal(tx, inv);
  // If the rule was switched off after the draft was saved, its payment has to be recorded and verified like any other.
  if (!inv.paidOn || !inv.paidMethod || !(await invoicesArrivePaid(tx, actor.organizationId))) return false;
  return !!(await settleInvoiceTx(tx, actor, id, { on: inv.paidOn, method: inv.paidMethod, account: inv.paidAccount }));
}

/** `paid` replaces what the draft says about payment: details = paid, null = not paid yet, undefined = keep the draft's. */
export async function approveInvoice(actor: Actor, id: string, noteRaw?: string | null, paid?: PaidDetails | null): Promise<{ paid: boolean }> {
  assertCan(actor, "invoice:approve");
  return db.transaction(async (tx) => {
    let inv = await lockInvoice(tx, actor, id);
    if (paid !== undefined && inv.status === "draft") {
      [inv] = (await tx.update(invoices).set(await paidColumns(tx, actor, paid)).where(eq(invoices.id, id)).returning()) as [typeof inv];
    }
    return { paid: await approveInvoiceTx(tx, actor, inv, noteRaw) };
  });
}

/** Settles an approved invoice in one step: the rest of its balance was paid on the given date. */
export async function markInvoicePaid(actor: Actor, id: string, paid: PaidDetails): Promise<{ paymentId: string }> {
  assertCan(actor, "payment:write");
  return db.transaction(async (tx) => {
    const inv = await lockInvoice(tx, actor, id);
    if (inv.status === "paid") throw new DomainError("conflict", "This invoice is already paid.");
    if (!["open", "partially_paid"].includes(inv.status)) throw new DomainError("conflict", `A ${inv.status} invoice can't be marked as paid.`);
    const columns = await paidColumns(tx, actor, paid);
    const paymentId = await settleInvoiceTx(tx, actor, id, paid);
    if (!paymentId) throw new DomainError("conflict", "A payment for this invoice is already waiting for verification. Verify that one instead.");
    await tx.update(invoices).set({ ...columns, updatedAt: new Date() }).where(eq(invoices.id, id));
    return { paymentId };
  });
}

export async function voidInvoice(actor: Actor, id: string, reasonRaw: string): Promise<void> {
  assertCan(actor, "invoice:approve");
  const reason = clean(reasonRaw, 500);
  if (!reason) throw new DomainError("invalid", "Give a reason for voiding.");
  await db.transaction(async (tx) => {
    const inv = await lockInvoice(tx, actor, id);
    if (inv.status === "void") throw new DomainError("conflict", "This invoice is already void.");
    // A payment that was only recorded because this invoice came in paid goes with it.
    await reverseSettlementTx(tx, actor, id, `Invoice ${inv.invoiceNumber} was voided: ${reason}`);
    const [active] = await tx.select({ n: sql<number>`COUNT(*)`.mapWith(Number) }).from(paymentAllocations)
      .innerJoin(payments, eq(payments.id, paymentAllocations.paymentId))
      .where(and(eq(paymentAllocations.invoiceId, id), isNull(paymentAllocations.reversedAt), inArray(payments.status, ["pending", "verified"])));
    if ((active?.n ?? 0) > 0) throw new DomainError("conflict", "This invoice has payments applied. Reverse those allocations before voiding it.");
    const [credits] = await tx.select({ n: sql<number>`COUNT(*)`.mapWith(Number) }).from(creditNotes)
      .where(and(eq(creditNotes.invoiceId, id), eq(creditNotes.status, "approved")));
    if ((credits?.n ?? 0) > 0) throw new DomainError("conflict", "This invoice has approved credit notes. Void them first.");
    await tx.update(invoices).set({ status: "void", voidedBy: actor.userId, voidedAt: new Date(), voidReason: reason, updatedAt: new Date() }).where(eq(invoices.id, id));
    await writeAudit(tx, auditActor(actor), { action: "invoice.void", resourceType: "invoice", resourceId: id, before: { status: inv.status }, after: { status: "void", reason } });
    await resolveApproval(tx, { organizationId: actor.organizationId, type: "invoice_approval", resourceId: id, status: "cancelled", by: actor.userId, note: "The invoice was voided." });
    await unlinkInvoiceFromRenewal(tx, actor.organizationId, id);
    // The file has no invoice any more, so it can be reviewed and entered again.
    const released = await tx.update(documents).set({ status: "needs_review", linkedInvoiceId: null, linkedAt: null, linkedBy: null, updatedAt: new Date() })
      .where(and(eq(documents.organizationId, actor.organizationId), eq(documents.linkedInvoiceId, id))).returning({ id: documents.id });
    for (const d of released) await writeAudit(tx, auditActor(actor), { action: "document.unlink", resourceType: "document", resourceId: d.id, before: { invoiceId: id }, after: { reason } });
  });
}

export async function setInvoiceDisputed(actor: Actor, id: string, disputed: boolean, noteRaw?: string | null): Promise<void> {
  assertCan(actor, "invoice:approve");
  await db.transaction(async (tx) => {
    const inv = await lockInvoice(tx, actor, id);
    if (disputed) {
      if (!["open", "partially_paid"].includes(inv.status)) throw new DomainError("conflict", "Only unpaid approved invoices can be disputed.");
      await tx.update(invoices).set({ status: "disputed", updatedAt: new Date() }).where(eq(invoices.id, id));
    } else {
      if (inv.status !== "disputed") throw new DomainError("conflict", "This invoice isn't disputed.");
      await tx.update(invoices).set({ status: "open", updatedAt: new Date() }).where(eq(invoices.id, id));
      await recomputeInvoiceStatuses(tx, [id]);
    }
    await writeAudit(tx, auditActor(actor), {
      action: disputed ? "invoice.dispute" : "invoice.resolve_dispute", resourceType: "invoice", resourceId: id,
      before: { status: inv.status }, after: { note: clean(noteRaw, 1000) },
    });
  });
}

export async function getInvoiceLedger(actor: Actor, id: string) {
  assertCan(actor, "invoice:read");
  const [inv] = await db.select({ id: invoices.id }).from(invoices).where(and(eq(invoices.id, id), eq(invoices.organizationId, actor.organizationId)));
  if (!inv) throw new DomainError("not_found", "Invoice not found.");
  return (await invoiceLedgers(db, [id])).get(id)!;
}
