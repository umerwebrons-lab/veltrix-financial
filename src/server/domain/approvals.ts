import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { approvalRequests } from "@/db/schema";
import { DECIDE_PERMISSION, type ApprovalType } from "@/server/approvals";
import { type Actor, DomainError, assertCan } from "./common";
import { approveInvoice, rejectInvoiceApproval } from "./invoices";
import { markPaymentFailed, verifyPayment } from "./payments";
import { decideRenewal } from "./renewals";

/**
 * Decides a request from the queue by running the same operation as the item's own page, with the
 * same rules (including "you can't verify a payment you recorded"). That operation closes the request.
 */
export async function decideApproval(actor: Actor, requestId: string, verdict: "approve" | "reject", note?: string | null): Promise<string> {
  assertCan(actor, "approval:act");
  const [r] = await db.select().from(approvalRequests).where(and(eq(approvalRequests.id, requestId), eq(approvalRequests.organizationId, actor.organizationId)));
  if (!r) throw new DomainError("not_found", "Approval request not found.");
  if (r.status !== "pending") throw new DomainError("conflict", "This request has already been decided.");
  const permission = DECIDE_PERMISSION[r.type as ApprovalType];
  if (!permission) throw new DomainError("conflict", "This kind of request can't be decided here.");
  assertCan(actor, permission);
  const ok = verdict === "approve";
  switch (r.type) {
    case "invoice_approval":
      if (!ok) { await rejectInvoiceApproval(actor, r.resourceId, note ?? ""); return "Sent back. The invoice is still a draft."; }
      return (await approveInvoice(actor, r.resourceId, note)).paid ? "Invoice approved and recorded as paid." : "Invoice approved.";
    case "payment_verification":
      if (ok) await verifyPayment(actor, r.resourceId, note); else await markPaymentFailed(actor, r.resourceId, note ?? "");
      return ok ? "Payment verified. Invoice balances are updated." : "Payment marked as failed.";
    default:
      await decideRenewal(actor, r.resourceId, { decision: ok ? "renew" : "cancel", notes: note });
      return ok ? "Renewal confirmed." : "Renewal declined. Remember to cancel with the vendor.";
  }
}
