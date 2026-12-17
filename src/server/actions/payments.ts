"use server";
import { redirect } from "next/navigation";
import { refresh } from "next/cache";
import { actor, fail, ok, str, opt, type ActionState } from "./runtime";
import {
  recordPayment, verifyPayment, markPaymentFailed, reversePayment, allocatePayment, reverseAllocation, recordRefund, setRefundStatus,
  PAYMENT_METHODS, type PaymentMethod, type AllocationInput,
} from "@/server/domain/payments";
import { DomainError } from "@/server/domain/common";

function allocations(f: FormData): AllocationInput[] {
  const out: AllocationInput[] = [];
  for (const [k, v] of f.entries()) {
    if (!k.startsWith("alloc:")) continue;
    const amount = String(v).trim();
    if (amount) out.push({ invoiceId: k.slice(6), amount });
  }
  return out.slice(0, 200);
}

export async function recordPaymentAction(_: ActionState, f: FormData): Promise<ActionState> {
  let id: string;
  try {
    const method = str(f, "method");
    if (!(PAYMENT_METHODS as readonly string[]).includes(method)) throw new DomainError("invalid", "Choose a payment method.");
    ({ id } = await recordPayment(await actor("payment:write"), {
      vendorId: str(f, "vendorId"), paymentDate: str(f, "paymentDate"), currency: str(f, "currency"), amount: str(f, "amount"),
      method: method as PaymentMethod, reference: opt(f, "reference"), accountNickname: opt(f, "accountNickname"), notes: opt(f, "notes"),
      idempotencyKey: opt(f, "idempotencyKey"), allocations: allocations(f),
    }));
  } catch (e) { return fail(e); }
  redirect(`/payments/${id}`);
}

export async function verifyPaymentAction(id: string, _: ActionState, f: FormData): Promise<ActionState> {
  try { await verifyPayment(await actor("payment:verify"), id, opt(f, "reason")); } catch (e) { return fail(e); }
  refresh();
  return ok("Payment verified. Invoice balances are updated.");
}

export async function failPaymentAction(id: string, _: ActionState, f: FormData): Promise<ActionState> {
  try { await markPaymentFailed(await actor("payment:verify"), id, str(f, "reason")); } catch (e) { return fail(e); }
  refresh();
  return ok("Payment marked as failed.");
}

export async function reversePaymentAction(id: string, _: ActionState, f: FormData): Promise<ActionState> {
  try { await reversePayment(await actor("payment:reverse"), id, str(f, "reason")); } catch (e) { return fail(e); }
  refresh();
  return ok("Payment reversed. Invoice balances are re-opened.");
}

export async function allocatePaymentAction(id: string, _: ActionState, f: FormData): Promise<ActionState> {
  try { await allocatePayment(await actor("payment:write"), id, allocations(f)); } catch (e) { return fail(e); }
  refresh();
  return ok("Allocations saved.");
}

export async function reverseAllocationAction(allocationId: string, _: ActionState, f: FormData): Promise<ActionState> {
  try { await reverseAllocation(await actor("payment:reverse"), allocationId, str(f, "reason")); } catch (e) { return fail(e); }
  refresh();
  return ok("Allocation reversed.");
}

export async function recordRefundAction(paymentId: string, _: ActionState, f: FormData): Promise<ActionState> {
  try {
    await recordRefund(await actor("payment:write"), paymentId, { amount: str(f, "amount"), refundDate: str(f, "refundDate"), reason: opt(f, "reason") });
  } catch (e) { return fail(e); }
  refresh();
  return ok("Refund recorded as pending.");
}

export async function refundStatusAction(refundId: string, next: "confirmed" | "void", _: ActionState, _f: FormData): Promise<ActionState> {
  try { await setRefundStatus(await actor("payment:verify"), refundId, next); } catch (e) { return fail(e); }
  refresh();
  return ok(next === "confirmed" ? "Refund confirmed." : "Refund voided.");
}
