"use server";
import { redirect } from "next/navigation";
import { refresh } from "next/cache";
import { actor, fail, ok, str, opt, type ActionState } from "./runtime";
import { decideRenewal, type RenewalDecision } from "@/server/domain/renewals";
import { decideApproval } from "@/server/domain/approvals";
import { requestInvoiceApproval } from "@/server/domain/invoices";
import { markAllRead, openNotification } from "@/server/domain/notifications";
import { DomainError } from "@/server/domain/common";

const DONE: Record<RenewalDecision["decision"], string> = {
  renew: "Renewal confirmed.", renegotiate: "Renewal confirmed at the new price.", defer: "You'll be reminded on that day.", cancel: "Marked as not renewing.",
};

export async function decideRenewalAction(id: string, decision: RenewalDecision["decision"], _: ActionState, f: FormData): Promise<ActionState> {
  try {
    const a = await actor("renewal:decide");
    const notes = opt(f, "reason");
    const input: RenewalDecision =
      decision === "renegotiate" ? { decision, newAmount: str(f, "newAmount"), notes }
      : decision === "defer" ? { decision, deferToDate: str(f, "deferToDate"), notes }
      : { decision, notes };
    if (!(decision in DONE)) throw new DomainError("invalid", "Choose a decision.");
    await decideRenewal(a, id, input);
  } catch (e) { return fail(e); }
  refresh();
  return ok(DONE[decision]);
}

export async function decideApprovalAction(id: string, verdict: "approve" | "reject", _: ActionState, f: FormData): Promise<ActionState> {
  let message: string;
  try { message = await decideApproval(await actor("approval:act"), id, verdict === "approve" ? "approve" : "reject", opt(f, "reason")); } catch (e) { return fail(e); }
  refresh();
  return ok(message);
}

export async function requestInvoiceApprovalAction(id: string, _: ActionState, _f: FormData): Promise<ActionState> {
  try { await requestInvoiceApproval(await actor("invoice:write"), id); } catch (e) { return fail(e); }
  refresh();
  return ok("Approval requested.");
}

export async function openNotificationAction(f: FormData): Promise<void> {
  const href = await openNotification(await actor(), str(f, "id"));
  redirect(href ?? "/notifications");
}

export async function markAllReadAction(): Promise<void> {
  await markAllRead(await actor());
  refresh();
}
