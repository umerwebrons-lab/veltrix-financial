"use server";
import { redirect } from "next/navigation";
import { refresh } from "next/cache";
import { actor, fail, ok, str, opt, int, type ActionState } from "./runtime";
import {
  createSubscription, updateSubscriptionDetails, changePrice, changeTerms, changeLifecycle,
  BILLING_CYCLES, type BillingCycle, type IntervalUnit, type SubscriptionDetails, type TermsInput, type LifecycleAction,
} from "@/server/domain/subscriptions";
import { DomainError } from "@/server/domain/common";

const details = (f: FormData): SubscriptionDetails => ({
  vendorId: str(f, "vendorId"), name: str(f, "name"), description: opt(f, "description"), categoryId: opt(f, "categoryId"),
  departmentId: opt(f, "departmentId"), costCenterId: opt(f, "costCenterId"), brandId: opt(f, "brandId"), ownerId: opt(f, "ownerId"),
  planName: opt(f, "planName"), seats: int(f, "seats"), renewalMode: str(f, "renewalMode") === "manual_approval" ? "manual_approval" : "auto",
  notes: opt(f, "notes"),
});

function terms(f: FormData): TermsInput {
  const cycle = str(f, "billingCycle");
  if (!(BILLING_CYCLES as readonly string[]).includes(cycle)) throw new DomainError("invalid", "Choose a billing cycle.");
  const anchor = str(f, "anchorDate");
  if (!anchor) throw new DomainError("invalid", "Next billing date is required.");
  return {
    billingCycle: cycle as BillingCycle, intervalUnit: (opt(f, "intervalUnit") ?? undefined) as IntervalUnit | undefined,
    intervalCount: int(f, "intervalCount") ?? undefined, anchorDate: anchor, billingTimezone: str(f, "billingTimezone") || "UTC",
    noticePeriodDays: int(f, "noticePeriodDays") ?? 0, contractStartDate: opt(f, "contractStartDate"), contractEndDate: opt(f, "contractEndDate"),
  };
}

export async function createSubscriptionAction(_: ActionState, f: FormData): Promise<ActionState> {
  let id: string;
  try {
    id = (await createSubscription(await actor("subscription:write"), {
      ...details(f), ...terms(f), status: str(f, "status") === "trial" ? "trial" : "active", trialEndDate: opt(f, "trialEndDate"),
      amount: str(f, "amount"), currency: str(f, "currency"),
    })).id;
  } catch (e) { return fail(e); }
  redirect(`/subscriptions/${id}`);
}

export async function updateSubscriptionAction(id: string, _: ActionState, f: FormData): Promise<ActionState> {
  try { await updateSubscriptionDetails(await actor("subscription:write"), id, details(f)); } catch (e) { return fail(e); }
  refresh();
  return ok("Subscription saved.");
}

export async function changePriceAction(id: string, _: ActionState, f: FormData): Promise<ActionState> {
  let increased = false;
  try {
    ({ increased } = await changePrice(await actor("subscription:write"), id, {
      amount: str(f, "amount"), currency: str(f, "currency"), effectiveFrom: str(f, "effectiveFrom"), reason: opt(f, "reason"),
    }));
  } catch (e) { return fail(e); }
  refresh();
  return ok(increased ? "Price increase recorded." : "Price change recorded.");
}

export async function changeTermsAction(id: string, _: ActionState, f: FormData): Promise<ActionState> {
  try {
    await changeTerms(await actor("subscription:write"), id, { ...terms(f), effectiveFrom: str(f, "effectiveFrom") });
  } catch (e) { return fail(e); }
  refresh();
  return ok("New terms recorded.");
}

export async function lifecycleAction(id: string, type: LifecycleAction["type"], _: ActionState, f: FormData): Promise<ActionState> {
  try {
    const a = await actor("subscription:write");
    const action: LifecycleAction =
      type === "pause" ? { type, resumeDate: opt(f, "resumeDate") }
      : type === "cancel" ? { type, effectiveDate: str(f, "effectiveDate"), reason: opt(f, "reason") }
      : { type } as LifecycleAction;
    if (type === "cancel" && !str(f, "effectiveDate")) throw new DomainError("invalid", "Choose the date the cancellation takes effect.");
    await changeLifecycle(a, id, action);
  } catch (e) { return fail(e); }
  refresh();
  return ok("Status updated.");
}
