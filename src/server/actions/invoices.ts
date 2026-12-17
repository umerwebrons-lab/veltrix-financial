"use server";
import { redirect } from "next/navigation";
import { refresh } from "next/cache";
import { actor, fail, ok, str, opt, type ActionState } from "./runtime";
import {
  createInvoice, updateDraftInvoice, approveInvoice, voidInvoice, setInvoiceDisputed, type InvoiceInput, type InvoiceLineInput,
} from "@/server/domain/invoices";
import { createCreditNote, approveCreditNote, voidCreditNote } from "@/server/domain/payments";
import { DomainError } from "@/server/domain/common";

function invoiceInput(f: FormData): InvoiceInput {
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
  };
}

export async function createInvoiceAction(_: ActionState, f: FormData): Promise<ActionState> {
  let id: string;
  try {
    id = (await createInvoice(await actor("invoice:write"), invoiceInput(f))).id;
  } catch (e) {
    if (e instanceof DomainError && e.code === "duplicate" && e.details?.invoiceId) {
      return { error: e.message, at: Date.now(), data: { duplicateOf: e.details.invoiceId } };
    }
    return fail(e);
  }
  redirect(`/invoices/${id}`);
}

export async function updateInvoiceAction(id: string, _: ActionState, f: FormData): Promise<ActionState> {
  try { await updateDraftInvoice(await actor("invoice:write"), id, invoiceInput(f)); } catch (e) { return fail(e); }
  redirect(`/invoices/${id}`);
}

export async function approveInvoiceAction(id: string, _: ActionState, _f: FormData): Promise<ActionState> {
  try { await approveInvoice(await actor("invoice:approve"), id); } catch (e) { return fail(e); }
  refresh();
  return ok("Invoice approved.");
}

export async function voidInvoiceAction(id: string, _: ActionState, f: FormData): Promise<ActionState> {
  try { await voidInvoice(await actor("invoice:approve"), id, str(f, "reason")); } catch (e) { return fail(e); }
  refresh();
  return ok("Invoice voided.");
}

export async function disputeInvoiceAction(id: string, disputed: boolean, _: ActionState, f: FormData): Promise<ActionState> {
  try { await setInvoiceDisputed(await actor("invoice:approve"), id, disputed, opt(f, "reason")); } catch (e) { return fail(e); }
  refresh();
  return ok(disputed ? "Marked as disputed." : "Dispute resolved.");
}

export async function createCreditNoteAction(invoiceId: string, vendorId: string, currency: string, _: ActionState, f: FormData): Promise<ActionState> {
  try {
    await createCreditNote(await actor("invoice:write"), {
      vendorId, invoiceId, currency, creditNumber: opt(f, "creditNumber"), issueDate: str(f, "issueDate"), amount: str(f, "amount"), reason: opt(f, "reason"),
    });
  } catch (e) { return fail(e); }
  refresh();
  return ok("Credit note added as a draft. It needs approval before it reduces the balance.");
}

export async function creditNoteStatusAction(id: string, next: "approve" | "void", _: ActionState, _f: FormData): Promise<ActionState> {
  try {
    const a = await actor("invoice:approve");
    if (next === "approve") await approveCreditNote(a, id); else await voidCreditNote(a, id);
  } catch (e) { return fail(e); }
  refresh();
  return ok(next === "approve" ? "Credit note approved." : "Credit note voided.");
}
