import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { db, type DbOrTx, type Tx } from "@/db";
import { invoices, invoiceLines, vendors, subscriptions, paymentAllocations, payments, creditNotes } from "@/db/schema";
import { writeAudit } from "@/lib/audit";
import { moneyString, parseAmount, toDecimal, Decimal, roundMoney, minorUnits } from "@/lib/money";
import { type Actor, DomainError, assertCan, auditActor, assertCurrency, assertIsoDate, clean, isUniqueViolation } from "./common";
import { assertReference } from "./reference";
import { invoiceLedgers, recomputeInvoiceStatuses } from "./ledger";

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
  const [inv] = await tx.insert(invoices).values({
    organizationId: actor.organizationId, vendorId: input.vendorId, subscriptionId: input.subscriptionId ?? null,
    categoryId: input.categoryId ?? null, invoiceNumber: v.number, normalizedNumber: v.normalized,
    invoiceDate: input.invoiceDate, dueDate: input.dueDate ?? null, periodStart: input.periodStart ?? null, periodEnd: input.periodEnd ?? null,
    currencyCode: v.currency, subtotal: v.totals.subtotal, discountAmount: v.totals.discountAmount, taxAmount: v.totals.taxAmount,
    totalAmount: v.totals.totalAmount, status: "draft", source, documentId: input.documentId ?? null,
    notes: clean(input.notes, 4000), createdBy: actor.userId,
  }).returning();
  await tx.insert(invoiceLines).values(v.totals.lines.map((l, i) => ({ organizationId: actor.organizationId, invoiceId: inv!.id, sortOrder: i, ...l })));
  await writeAudit(tx, auditActor(actor), { action: "invoice.create", resourceType: "invoice", resourceId: inv!.id, after: { ...inv, lines: v.totals.lines } });
  return { id: inv!.id };
}

export async function createInvoice(actor: Actor, input: InvoiceInput): Promise<{ id: string }> {
  assertCan(actor, "invoice:write");
  if (input.documentId) throw new DomainError("invalid", "Create invoices from documents on the document's review page.");
  try {
    return await db.transaction((tx) => insertInvoiceTx(tx, actor, input, "manual"));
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
      const [after] = await tx.update(invoices).set({
        vendorId: input.vendorId, subscriptionId: input.subscriptionId ?? null, categoryId: input.categoryId ?? null,
        invoiceNumber: v.number, normalizedNumber: v.normalized, invoiceDate: input.invoiceDate, dueDate: input.dueDate ?? null,
        periodStart: input.periodStart ?? null, periodEnd: input.periodEnd ?? null, currencyCode: v.currency,
        subtotal: v.totals.subtotal, discountAmount: v.totals.discountAmount, taxAmount: v.totals.taxAmount, totalAmount: v.totals.totalAmount,
        notes: clean(input.notes, 4000), updatedAt: new Date(),
      }).where(eq(invoices.id, id)).returning();
      await tx.delete(invoiceLines).where(eq(invoiceLines.invoiceId, id));
      await tx.insert(invoiceLines).values(v.totals.lines.map((l, i) => ({ organizationId: actor.organizationId, invoiceId: id, sortOrder: i, ...l })));
      await writeAudit(tx, auditActor(actor), { action: "invoice.update", resourceType: "invoice", resourceId: id, before, after: { ...after, lines: v.totals.lines } });
    });
  } catch (e) {
    if (isUniqueViolation(e, "invoices_dup_uq")) throw new DomainError("duplicate", "This invoice number is already recorded for this vendor.");
    throw e;
  }
}

export async function approveInvoice(actor: Actor, id: string): Promise<void> {
  assertCan(actor, "invoice:approve");
  await db.transaction(async (tx) => {
    const inv = await lockInvoice(tx, actor, id);
    if (inv.status !== "draft") throw new DomainError("conflict", "Only draft invoices can be approved.");
    await tx.update(invoices).set({ status: "open", approvedBy: actor.userId, approvedAt: new Date(), updatedAt: new Date() }).where(eq(invoices.id, id));
    await recomputeInvoiceStatuses(tx, [id]); // approved credits may already cover it
    await writeAudit(tx, auditActor(actor), { action: "invoice.approve", resourceType: "invoice", resourceId: id, before: { status: "draft" }, after: { status: "open" } });
  });
}

export async function voidInvoice(actor: Actor, id: string, reasonRaw: string): Promise<void> {
  assertCan(actor, "invoice:approve");
  const reason = clean(reasonRaw, 500);
  if (!reason) throw new DomainError("invalid", "Give a reason for voiding.");
  await db.transaction(async (tx) => {
    const inv = await lockInvoice(tx, actor, id);
    if (inv.status === "void") throw new DomainError("conflict", "This invoice is already void.");
    const [active] = await tx.select({ n: sql<number>`COUNT(*)`.mapWith(Number) }).from(paymentAllocations)
      .innerJoin(payments, eq(payments.id, paymentAllocations.paymentId))
      .where(and(eq(paymentAllocations.invoiceId, id), isNull(paymentAllocations.reversedAt), inArray(payments.status, ["pending", "verified"])));
    if ((active?.n ?? 0) > 0) throw new DomainError("conflict", "This invoice has payments applied. Reverse those allocations before voiding it.");
    const [credits] = await tx.select({ n: sql<number>`COUNT(*)`.mapWith(Number) }).from(creditNotes)
      .where(and(eq(creditNotes.invoiceId, id), eq(creditNotes.status, "approved")));
    if ((credits?.n ?? 0) > 0) throw new DomainError("conflict", "This invoice has approved credit notes. Void them first.");
    await tx.update(invoices).set({ status: "void", voidedBy: actor.userId, voidedAt: new Date(), voidReason: reason, updatedAt: new Date() }).where(eq(invoices.id, id));
    await writeAudit(tx, auditActor(actor), { action: "invoice.void", resourceType: "invoice", resourceId: id, before: { status: inv.status }, after: { status: "void", reason } });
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
