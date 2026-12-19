import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import * as s from "@/db/schema";
import type { DB } from "@/db";
import { createTestDb } from "../helpers/db";
import { makeOrg } from "../helpers/fixtures";
import { textPdf, invoiceLines } from "../helpers/pdf";
import { localStore, setStore } from "@/lib/storage";
import { addDaysIso } from "@/lib/dates";
import { DomainError, type Actor } from "@/server/domain/common";
import { decideApproval } from "@/server/domain/approvals";
import { createInvoiceFromDocument, uploadDocument } from "@/server/domain/documents";
import { approveInvoice, createInvoice, markInvoicePaid, updateDraftInvoice, voidInvoice, type InvoiceInput } from "@/server/domain/invoices";
import { recordPayment, recordRefund, reversePayment, type PaidDetails } from "@/server/domain/payments";
import { createSubscription } from "@/server/domain/subscriptions";
import { createVendor } from "@/server/domain/vendors";
import { processDocument } from "@/server/extraction/pipeline";
import { setAiProvider } from "@/server/extraction/ai";
import { getDashboard } from "@/server/queries/dashboard";
import { getDocumentReview } from "@/server/queries/documents";
import { listInvoices } from "@/server/queries/invoices";
import { listApprovals } from "@/server/queries/renewals";
import type { SessionContext } from "@/lib/auth/service";

let db: DB, dir: string;
let org: string, owner: Actor, admin: Actor, operator: Actor, approver: Actor, vendorId: string;
const err = (code: string) => (e: unknown) => e instanceof DomainError && e.code === code;

const today = new Date().toISOString().slice(0, 10);
const paid: PaidDetails = { on: "2026-11-03", method: "card", account: "Visa 4242" };
let seq = 0;
const input = (over: Partial<InvoiceInput> = {}): InvoiceInput => ({
  vendorId, invoiceNumber: `P-${++seq}`, invoiceDate: "2026-11-03", dueDate: "2026-11-03", currency: "USD",
  lines: [{ description: "Calling plan", quantity: "1", unitAmount: "90.00" }], taxAmount: "9.50", paid, ...over,
});
const invoice = async (id: string) => (await db.select().from(s.invoices).where(eq(s.invoices.id, id)))[0]!;
const paymentsFor = (invoiceId: string) => db.select({ p: s.payments, a: s.paymentAllocations }).from(s.payments)
  .innerJoin(s.paymentAllocations, eq(s.paymentAllocations.paymentId, s.payments.id)).where(eq(s.paymentAllocations.invoiceId, invoiceId));
const setRule = (on: boolean) => db.update(s.organizations).set({ invoicesArrivePaid: on }).where(eq(s.organizations.id, org));

beforeAll(async () => {
  ({ db } = await createTestDb());
  dir = await mkdtemp(path.join(os.tmpdir(), "veltrix-paid-"));
  setStore(localStore(dir));
  setAiProvider(null);
});
afterAll(async () => { setAiProvider(undefined); await rm(dir, { recursive: true, force: true }); });
beforeEach(async () => {
  const o = await makeOrg(db, ["owner", "finance_admin", "finance_operator", "approver"]);
  org = o.orgId; owner = o.actors.owner!; admin = o.actors.finance_admin!; operator = o.actors.finance_operator!; approver = o.actors.approver!;
  vendorId = (await createVendor(owner, { name: "Northwind Cloud, Inc.", defaultCurrency: "USD" })).id;
});

describe("invoices that are already paid when they're added", () => {
  it("are approved and settled in one step, with a real payment on the stated date", async () => {
    const { id } = await createInvoice(owner, input());
    expect(await invoice(id)).toMatchObject({ status: "paid", paidOn: "2026-11-03", paidMethod: "card" });
    const rows = await paymentsFor(id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.p).toMatchObject({ status: "verified", paymentDate: "2026-11-03", method: "card", accountNickname: "Visa 4242", settlesInvoiceId: id, verifiedBy: owner.userId });
    expect(Number(rows[0]!.p.amount)).toBe(99.5);
    expect(Number(rows[0]!.a.amount)).toBe(99.5);
    const audit = await db.select().from(s.auditEvents).where(eq(s.auditEvents.resourceId, rows[0]!.p.id));
    expect(audit.map((a) => a.action)).toEqual(["payment.record"]);
    expect(audit[0]!.after).toMatchObject({ basis: "invoice_arrived_paid" });
  });

  it("never show as unpaid, overdue or waiting for anyone", async () => {
    await createInvoice(owner, input());
    expect(await listInvoices(org, today, { filter: "unpaid" })).toHaveLength(0);
    expect(await listInvoices(org, today, { filter: "overdue" })).toHaveLength(0);
    expect(await listApprovals(org, "waiting")).toHaveLength(0);
    expect(await db.select().from(s.notifications).where(eq(s.notifications.organizationId, org))).toHaveLength(0);
    const d = await getDashboard({ organizationId: org, baseCurrency: "USD" } as SessionContext, today);
    expect(d.overdue).toHaveLength(0);
    expect(Number(d.position.outstanding)).toBe(0);
    expect(d.recentPayments).toHaveLength(1);
    expect(d.recentPayments[0]!.invoices).toMatch(/^P-/);
  });

  it("go to an approver when the person entering them can't approve, and are paid on approval", async () => {
    const { id } = await createInvoice(operator, input());
    expect((await invoice(id)).status).toBe("draft");
    expect(await paymentsFor(id)).toHaveLength(0);
    const [request] = await listApprovals(org, "waiting");
    expect(request).toMatchObject({ type: "invoice_approval", resourceId: id, paidOn: "2026-11-03" });
    expect(await decideApproval(approver, request!.id, "approve")).toBe("Invoice approved and recorded as paid.");
    expect((await invoice(id)).status).toBe("paid");
    expect(await listApprovals(org, "waiting")).toHaveLength(0);
  });

  it("can still be entered as not paid yet, then marked as paid later", async () => {
    const { id } = await createInvoice(owner, input({ paid: null }));
    expect((await invoice(id)).status).toBe("draft");
    expect(await approveInvoice(owner, id)).toEqual({ paid: false });
    expect((await invoice(id)).status).toBe("open");
    await expect(markInvoicePaid(approver, id, paid)).rejects.toSatisfy(err("forbidden"));
    await markInvoicePaid(owner, id, paid);
    expect((await invoice(id)).status).toBe("paid");
    await expect(markInvoicePaid(owner, id, paid)).rejects.toSatisfy(err("conflict"));
    expect(await paymentsFor(id)).toHaveLength(1);
  });

  it("let the approver say how an older draft was paid, or that it wasn't", async () => {
    const a = (await createInvoice(owner, input({ paid: null }))).id;
    expect(await approveInvoice(owner, a, null, paid)).toEqual({ paid: true });
    expect(await invoice(a)).toMatchObject({ status: "paid", paidOn: "2026-11-03" });
    const b = (await createInvoice(operator, input())).id;
    expect(await approveInvoice(approver, b, null, null)).toEqual({ paid: false });
    expect(await invoice(b)).toMatchObject({ status: "open", paidOn: null });
  });

  it("settle when a draft is edited to say so", async () => {
    const { id } = await createInvoice(owner, input({ paid: null }));
    await updateDraftInvoice(owner, id, input({ invoiceNumber: "P-EDIT" }));
    expect((await invoice(id)).status).toBe("paid");
    expect(await paymentsFor(id)).toHaveLength(1);
  });

  it("only cover what is left after a partial payment, and never double up on a pending one", async () => {
    const a = (await createInvoice(owner, input({ paid: null }))).id;
    await approveInvoice(owner, a);
    const part = await recordPayment(operator, { vendorId, paymentDate: "2026-11-04", currency: "USD", amount: "19.50", method: "wire", allocations: [{ invoiceId: a, amount: "19.50" }] });
    await markInvoicePaid(owner, a, paid); // 80.00, beside the pending 19.50
    expect((await paymentsFor(a)).filter((r) => r.p.status === "verified").map((r) => Number(r.p.amount))).toEqual([80]);
    expect((await invoice(a)).status).toBe("partially_paid");
    await expect(markInvoicePaid(owner, a, paid)).rejects.toThrow(/already waiting for verification/);
    expect(part.existing).toBe(false);
  });

  it("need no payment when the total is zero", async () => {
    const { id } = await createInvoice(owner, input({ lines: [{ description: "Free month", quantity: "1", unitAmount: "0" }], taxAmount: null }));
    expect((await invoice(id)).status).toBe("paid");
    expect(await paymentsFor(id)).toHaveLength(0);
  });

  it("reject payment dates in the future and unknown methods, and then save nothing", async () => {
    const before = (await listInvoices(org, today, { filter: "all" })).length;
    await expect(createInvoice(owner, input({ paid: { ...paid, on: addDaysIso(today, 5) } }))).rejects.toThrow(/can't be in the future/);
    await expect(createInvoice(owner, input({ paid: { ...paid, on: "" } }))).rejects.toSatisfy(err("invalid"));
    await expect(createInvoice(owner, input({ paid: { ...paid, method: "cash" as never } }))).rejects.toSatisfy(err("invalid"));
    expect(await listInvoices(org, today, { filter: "all" })).toHaveLength(before);
  });
});

describe("undoing a paid invoice", () => {
  it("voiding it reverses its own payment, and the number can be used again", async () => {
    const { id } = await createInvoice(owner, input({ invoiceNumber: "P-WRONG" }));
    await expect(voidInvoice(approver, id, "Wrong amount")).rejects.toSatisfy(err("forbidden"));
    expect((await invoice(id)).status).toBe("paid"); // nothing half-done
    await voidInvoice(admin, id, "Wrong amount");
    expect((await invoice(id)).status).toBe("void");
    const [row] = await paymentsFor(id);
    expect(row!.p.status).toBe("reversed");
    expect(row!.a.reversedAt).not.toBeNull();
    const again = await createInvoice(owner, input({ invoiceNumber: "P-WRONG" }));
    expect((await invoice(again.id)).status).toBe("paid");
  });

  it("keeps refused when money came back, or when a payment was recorded separately", async () => {
    const a = (await createInvoice(owner, input())).id;
    await recordRefund(owner, (await paymentsFor(a))[0]!.p.id, { amount: "10", refundDate: "2026-11-10" });
    await expect(voidInvoice(owner, a, "x")).rejects.toSatisfy(err("conflict"));
    const b = (await createInvoice(owner, input({ paid: null }))).id;
    await approveInvoice(owner, b);
    await recordPayment(operator, { vendorId, paymentDate: "2026-11-04", currency: "USD", amount: "5", method: "wire", allocations: [{ invoiceId: b, amount: "5" }] });
    await expect(voidInvoice(owner, b, "x")).rejects.toSatisfy(err("conflict"));
  });

  it("a bounced payment reopens the invoice, which can be settled again", async () => {
    const { id } = await createInvoice(owner, input());
    await reversePayment(owner, (await paymentsFor(id))[0]!.p.id, "Card charge disputed");
    expect((await invoice(id)).status).toBe("open");
    await markInvoicePaid(owner, id, { ...paid, on: "2026-11-20" });
    expect((await invoice(id)).status).toBe("paid");
    expect((await paymentsFor(id)).map((r) => r.p.status).sort()).toEqual(["reversed", "verified"]);
  });
});

describe("with the rule switched off", () => {
  it("refuses paid details and leaves saved ones for a separate payment", async () => {
    const { id } = await createInvoice(operator, input());
    await setRule(false);
    await expect(createInvoice(owner, input())).rejects.toSatisfy(err("conflict"));
    expect(await approveInvoice(approver, id)).toEqual({ paid: false });
    expect((await invoice(id)).status).toBe("open");
    await expect(markInvoicePaid(owner, id, paid)).rejects.toSatisfy(err("conflict"));
    expect(await paymentsFor(id)).toHaveLength(0);
  });
});

describe("from upload to renewal", () => {
  it("offers the printed payment date and card, and confirming settles the invoice and its renewal", async () => {
    const start = addDaysIso(today, 5);
    const sub = await createSubscription(owner, {
      vendorId, name: "Calling plan", currency: "USD", amount: "90.00", billingCycle: "monthly", anchorDate: start, billingTimezone: "UTC", noticePeriodDays: 1, renewalMode: "manual_approval", status: "active",
    } as Parameters<typeof createSubscription>[1]);
    const renewals = () => db.select().from(s.renewalOccurrences).where(and(eq(s.renewalOccurrences.subscriptionId, sub.id), eq(s.renewalOccurrences.scheduledDate, start)));
    expect((await renewals())[0]!.status).toBe("awaiting_approval");

    const doc = await uploadDocument(owner, { filename: "nov.pdf", bytes: await textPdf([...invoiceLines(), "Payment method: Visa ending in 4242", "Paid on 5 November 2026"]) });
    await processDocument(doc.id);
    const review = (await getDocumentReview(org, doc.id))!;
    expect(review.payment).toEqual({ on: "2026-11-05", method: "card", account: "Visa 4242" });

    const { invoiceId } = await createInvoiceFromDocument(owner, doc.id, input({ subscriptionId: sub.id, periodStart: start, paid: { on: review.payment.on!, method: "card", account: review.payment.account } }));
    expect(await invoice(invoiceId)).toMatchObject({ status: "paid", source: "document" });
    expect((await renewals())[0]).toMatchObject({ status: "renewed", linkedInvoiceId: invoiceId });
    expect(await listApprovals(org, "waiting")).toHaveLength(0);

    // Voiding undoes all of it: the file can be entered again and the renewal is open again.
    await voidInvoice(owner, invoiceId, "Wrong period");
    expect((await db.select().from(s.documents).where(eq(s.documents.id, doc.id)))[0]).toMatchObject({ status: "needs_review", linkedInvoiceId: null });
    expect((await renewals())[0]).toMatchObject({ status: "awaiting_approval", linkedInvoiceId: null });
    const second = await createInvoiceFromDocument(owner, doc.id, input({ subscriptionId: sub.id, periodStart: start }));
    expect((await invoice(second.invoiceId)).status).toBe("paid");
  });

  it("suggests how the vendor was paid last time when the document doesn't say", async () => {
    await createInvoice(owner, input());
    const doc = await uploadDocument(owner, { filename: "dec.pdf", bytes: await textPdf(invoiceLines()) });
    await processDocument(doc.id);
    expect((await getDocumentReview(org, doc.id))!.payment).toEqual({ on: null, method: "card", account: "Visa 4242" });
  });
});
