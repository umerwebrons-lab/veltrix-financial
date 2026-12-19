import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { renewalDecisions, renewalOccurrences, subscriptions, subscriptionTerms } from "@/db/schema";
import { writeAudit } from "@/lib/audit";
import { addDaysIso, formatDate, todayInTz } from "@/lib/dates";
import { resolveApproval } from "@/server/approvals";
import { notify, renewalRecipients } from "@/server/notify";
import { type Actor, DomainError, assertCan, auditActor, assertIsoDate, clean } from "./common";
import { changeLifecycleTx, changePriceTx } from "./subscriptions";

export type RenewalDecision =
  | { decision: "renew"; notes?: string | null }
  | { decision: "renegotiate"; newAmount: string; notes?: string | null }
  | { decision: "defer"; deferToDate: string; notes?: string | null }
  | { decision: "cancel"; notes?: string | null };

/**
 * Records what was decided about one renewal.
 *  renew        keep it at the expected price
 *  renegotiate  keep it at a new price, which applies from this billing date on
 *  defer        decide later; a reminder goes out on that day
 *  cancel       don't renew: the subscription ends the day before this billing date
 * Veltrix records decisions. It doesn't contact the vendor, and nothing here is an invoice or a payment.
 */
export async function decideRenewal(actor: Actor, occurrenceId: string, input: RenewalDecision, now = new Date()): Promise<void> {
  assertCan(actor, "renewal:decide");
  const notes = clean(input.notes, 1000);
  const org = actor.organizationId;
  await db.transaction(async (tx) => {
    const [found] = await tx.select({ subscriptionId: renewalOccurrences.subscriptionId }).from(renewalOccurrences)
      .where(and(eq(renewalOccurrences.id, occurrenceId), eq(renewalOccurrences.organizationId, org)));
    if (!found) throw new DomainError("not_found", "Renewal not found.");
    // Lock the subscription first, as every other change to it does, so two decisions can't interleave.
    const [sub] = await tx.select().from(subscriptions).where(and(eq(subscriptions.id, found.subscriptionId), eq(subscriptions.organizationId, org))).for("update");
    const [o] = await tx.select().from(renewalOccurrences).where(eq(renewalOccurrences.id, occurrenceId)).for("update");
    if (!sub || !o) throw new DomainError("not_found", "Renewal not found.");
    const [term] = await tx.select().from(subscriptionTerms).where(eq(subscriptionTerms.id, o.termId));
    const today = todayInTz(term!.billingTimezone, now);
    const past = o.scheduledDate < today;

    if (o.linkedInvoiceId) throw new DomainError("conflict", "An invoice for this renewal has been approved, so it already happened.");
    const changingMind = o.status === "renewed" && input.decision === "cancel" && !past;
    if (!["scheduled", "awaiting_approval"].includes(o.status) && !changingMind) {
      throw new DomainError("conflict", o.status === "renewed" ? "This renewal is already confirmed." : `This renewal is ${o.status}.`);
    }
    if (!["active", "trial"].includes(sub.status)) throw new DomainError("conflict", `The subscription is ${sub.status}.`);
    if (past && input.decision !== "renew") throw new DomainError("conflict", "This billing date has passed. Change the subscription itself instead.");

    // First, so the sync below doesn't close the request as "no longer needed". Rolled back with everything else on error.
    if (input.decision !== "defer") {
      await resolveApproval(tx, { organizationId: org, type: "renewal", resourceId: o.id, status: input.decision === "cancel" ? "rejected" : "approved", by: actor.userId, note: notes });
    }

    let newAmount: string | null = null, deferTo: string | null = null;
    switch (input.decision) {
      case "renew": break;
      case "renegotiate": {
        await changePriceTx(tx, actor, sub.id, {
          amount: input.newAmount, currency: o.currencyCode, effectiveFrom: o.scheduledDate, reason: notes ?? `New price agreed for the ${formatDate(o.scheduledDate)} renewal`,
        }, now);
        const [after] = await tx.select({ amount: renewalOccurrences.expectedAmount }).from(renewalOccurrences).where(eq(renewalOccurrences.id, o.id));
        newAmount = after!.amount;
        break;
      }
      case "defer":
        assertIsoDate(input.deferToDate, "Reminder date");
        if (!input.deferToDate || input.deferToDate <= today) throw new DomainError("invalid", "Choose a later day to be reminded.");
        if (input.deferToDate >= o.scheduledDate) throw new DomainError("invalid", `Choose a day before the renewal on ${formatDate(o.scheduledDate)}.`);
        deferTo = input.deferToDate;
        break;
      case "cancel":
        await changeLifecycleTx(tx, actor, sub.id, { type: "cancel", effectiveDate: addDaysIso(o.scheduledDate, -1), reason: notes });
        break;
    }
    await tx.insert(renewalDecisions).values({ organizationId: org, occurrenceId: o.id, decidedBy: actor.userId, decision: input.decision, notes, newAmount, deferToDate: deferTo });
    await writeAudit(tx, auditActor(actor), {
      action: `renewal.${input.decision}`, resourceType: "renewal", resourceId: o.id,
      before: { status: o.status, expectedAmount: o.expectedAmount }, after: { subscriptionId: sub.id, scheduledDate: o.scheduledDate, notes, newAmount, deferToDate: deferTo },
    });
    if (input.decision === "defer") return;

    const cancelled = input.decision === "cancel";
    await tx.update(renewalOccurrences).set({ status: cancelled ? "cancelled" : "renewed", updatedAt: new Date() }).where(eq(renewalOccurrences.id, o.id));
    const people = (await renewalRecipients(tx, org, sub.ownerId)).filter((u) => u !== actor.userId);
    await notify(tx, {
      organizationId: org, userIds: people, type: "renewal", href: `/renewals/${o.id}`, dedupeKey: `renewal:${o.id}:${input.decision}`,
      title: cancelled ? `${sub.name} won't be renewed` : `${sub.name} renewal confirmed for ${formatDate(o.scheduledDate)}`,
      body: cancelled ? `Cancel with the vendor by ${formatDate(o.noticeDeadline)}. Veltrix doesn't do this for you.` : notes,
    });
  });
}
