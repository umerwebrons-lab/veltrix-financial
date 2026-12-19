import { and, eq, isNull, desc } from "drizzle-orm";
import { db, type DbOrTx } from "@/db";
import { subscriptions, subscriptionTerms, subscriptionPrices, vendors, memberships } from "@/db/schema";
import { writeAudit } from "@/lib/audit";
import { moneyString, parseAmount, toDecimal } from "@/lib/money";
import { addDaysIso, formatDate, todayInTz } from "@/lib/dates";
import { type Actor, DomainError, assertCan, auditActor, assertCurrency, assertIsoDate, clean } from "./common";
import { assertTimezone } from "./common";
import { assertReference } from "./reference";
import { syncRenewals } from "@/server/renewals/sync";

export const BILLING_CYCLES = ["daily", "weekly", "monthly", "quarterly", "semiannual", "annual", "custom"] as const;
export type BillingCycle = (typeof BILLING_CYCLES)[number];
export type IntervalUnit = "day" | "week" | "month" | "year";

export function cycleInterval(cycle: BillingCycle, custom?: { unit?: IntervalUnit; count?: number }): { unit: IntervalUnit; count: number } {
  switch (cycle) {
    case "daily": return { unit: "day", count: 1 };
    case "weekly": return { unit: "week", count: 1 };
    case "monthly": return { unit: "month", count: 1 };
    case "quarterly": return { unit: "month", count: 3 };
    case "semiannual": return { unit: "month", count: 6 };
    case "annual": return { unit: "year", count: 1 };
    case "custom": {
      const unit = custom?.unit;
      const count = Math.trunc(custom?.count ?? 0);
      if (!unit || !["day", "week", "month", "year"].includes(unit)) throw new DomainError("invalid", "Choose a unit for the custom interval.");
      const max = { day: 3660, week: 520, month: 120, year: 10 }[unit];
      if (!(count >= 1 && count <= max)) throw new DomainError("invalid", `Custom interval must be between 1 and ${max} ${unit}s.`);
      return { unit, count };
    }
  }
}

function amountOrThrow(raw: string, currency: string): string {
  const d = parseAmount(raw, currency);
  if (!d) throw new DomainError("invalid", `Enter a valid amount in ${currency}.`);
  return moneyString(d, currency);
}

export type SubscriptionDetails = {
  vendorId: string;
  name: string;
  description?: string | null;
  categoryId?: string | null;
  departmentId?: string | null;
  costCenterId?: string | null;
  brandId?: string | null;
  ownerId?: string | null;
  planName?: string | null;
  seats?: number | null;
  renewalMode: "auto" | "manual_approval";
  notes?: string | null;
};

export type TermsInput = {
  billingCycle: BillingCycle;
  intervalUnit?: IntervalUnit;
  intervalCount?: number;
  anchorDate: string;
  billingTimezone: string;
  noticePeriodDays: number;
  contractStartDate?: string | null;
  contractEndDate?: string | null;
};

export type CreateSubscriptionInput = SubscriptionDetails & TermsInput & {
  status: "trial" | "active";
  trialEndDate?: string | null;
  amount: string;
  currency: string;
};

async function validateDetails(tx: DbOrTx, actor: Actor, d: SubscriptionDetails) {
  const org = actor.organizationId;
  const [v] = await tx.select({ id: vendors.id, status: vendors.status }).from(vendors).where(and(eq(vendors.id, d.vendorId), eq(vendors.organizationId, org)));
  if (!v) throw new DomainError("invalid", "Vendor not found.");
  await assertReference(org, "category", d.categoryId, tx);
  await assertReference(org, "department", d.departmentId, tx);
  await assertReference(org, "cost_center", d.costCenterId, tx);
  await assertReference(org, "brand", d.brandId, tx);
  if (d.ownerId) {
    const [m] = await tx.select({ id: memberships.id }).from(memberships)
      .where(and(eq(memberships.organizationId, org), eq(memberships.userId, d.ownerId), eq(memberships.status, "active")));
    if (!m) throw new DomainError("invalid", "Owner must be an active member of this organization.");
  }
  if (d.seats != null && !(Number.isInteger(d.seats) && d.seats >= 0 && d.seats <= 1_000_000)) throw new DomainError("invalid", "Seats must be a whole number.");
  const name = clean(d.name, 200);
  if (!name) throw new DomainError("invalid", "Subscription name is required.");
  return {
    vendorId: d.vendorId, name, description: clean(d.description, 2000), categoryId: d.categoryId ?? null,
    departmentId: d.departmentId ?? null, costCenterId: d.costCenterId ?? null, brandId: d.brandId ?? null,
    ownerId: d.ownerId ?? null, planName: clean(d.planName, 120), seats: d.seats ?? null,
    renewalMode: d.renewalMode === "manual_approval" ? "manual_approval" as const : "auto" as const, notes: clean(d.notes, 4000),
  };
}

function validateTerms(t: TermsInput) {
  assertIsoDate(t.anchorDate, "First billing date");
  assertIsoDate(t.contractStartDate, "Contract start");
  assertIsoDate(t.contractEndDate, "Contract end");
  if (t.contractStartDate && t.contractEndDate && t.contractEndDate < t.contractStartDate) throw new DomainError("invalid", "Contract end must be after contract start.");
  const notice = Math.trunc(t.noticePeriodDays ?? 0);
  if (!(notice >= 0 && notice <= 730)) throw new DomainError("invalid", "Notice period must be between 0 and 730 days.");
  const { unit, count } = cycleInterval(t.billingCycle, { unit: t.intervalUnit, count: t.intervalCount });
  return {
    billingCycle: t.billingCycle, intervalUnit: unit, intervalCount: count, anchorDate: t.anchorDate,
    billingTimezone: assertTimezone(t.billingTimezone || "UTC"), noticePeriodDays: notice,
    contractStartDate: t.contractStartDate ?? null, contractEndDate: t.contractEndDate ?? null,
  };
}

export async function createSubscription(actor: Actor, input: CreateSubscriptionInput): Promise<{ id: string }> {
  assertCan(actor, "subscription:write");
  const currency = assertCurrency(input.currency);
  const amount = amountOrThrow(input.amount, currency);
  const terms = validateTerms(input);
  assertIsoDate(input.trialEndDate, "Trial end");
  if (input.status === "trial" && !input.trialEndDate) throw new DomainError("invalid", "Trial subscriptions need a trial end date.");

  return db.transaction(async (tx) => {
    const details = await validateDetails(tx, actor, input);
    const [sub] = await tx.insert(subscriptions).values({
      organizationId: actor.organizationId, ...details, status: input.status,
      trialEndDate: input.status === "trial" ? input.trialEndDate ?? null : null, createdBy: actor.userId,
    }).returning();
    const effectiveFrom = terms.contractStartDate && terms.contractStartDate < terms.anchorDate ? terms.contractStartDate : terms.anchorDate;
    await tx.insert(subscriptionTerms).values({ organizationId: actor.organizationId, subscriptionId: sub!.id, ...terms, effectiveFrom, createdBy: actor.userId });
    await tx.insert(subscriptionPrices).values({
      organizationId: actor.organizationId, subscriptionId: sub!.id, amount, currencyCode: currency, effectiveFrom, createdBy: actor.userId, changeReason: "Initial price",
    });
    await writeAudit(tx, auditActor(actor), { action: "subscription.create", resourceType: "subscription", resourceId: sub!.id, after: { ...sub, terms, amount, currency } });
    await syncRenewals(tx, actor.organizationId, sub!.id);
    return { id: sub!.id };
  });
}

async function loadForUpdate(tx: DbOrTx, actor: Actor, id: string) {
  const [s] = await tx.select().from(subscriptions).where(and(eq(subscriptions.id, id), eq(subscriptions.organizationId, actor.organizationId))).for("update");
  if (!s) throw new DomainError("not_found", "Subscription not found.");
  return s;
}

export async function updateSubscriptionDetails(actor: Actor, id: string, input: SubscriptionDetails): Promise<void> {
  assertCan(actor, "subscription:write");
  await db.transaction(async (tx) => {
    const before = await loadForUpdate(tx, actor, id);
    if (before.status === "archived") throw new DomainError("conflict", "Archived subscriptions can't be edited. Restore it first.");
    const details = await validateDetails(tx, actor, input);
    const [after] = await tx.update(subscriptions).set({ ...details, updatedAt: new Date() }).where(eq(subscriptions.id, id)).returning();
    await writeAudit(tx, auditActor(actor), { action: "subscription.update", resourceType: "subscription", resourceId: id, before, after });
    if (before.renewalMode !== details.renewalMode || before.name !== details.name) await syncRenewals(tx, actor.organizationId, id);
  });
}

/** Price history: closes the open price the day before `effectiveFrom` and opens a new one. */
export type PriceChange = { amount: string; currency: string; effectiveFrom: string; reason?: string | null };

export async function changePrice(actor: Actor, id: string, input: PriceChange): Promise<{ increased: boolean }> {
  assertCan(actor, "subscription:write");
  return db.transaction((tx) => changePriceTx(tx, actor, id, input));
}

/** Permission is the caller's job: a renewal decision can also set a new price. */
export async function changePriceTx(tx: DbOrTx, actor: Actor, id: string, input: PriceChange, now = new Date()): Promise<{ increased: boolean }> {
  assertIsoDate(input.effectiveFrom, "Effective date");
  const currency = assertCurrency(input.currency);
  const amount = amountOrThrow(input.amount, currency);
  const sub = await loadForUpdate(tx, actor, id);
  if (sub.status === "archived" || sub.status === "cancelled") throw new DomainError("conflict", "Prices can't change on a cancelled or archived subscription.");
  const [open] = await tx.select().from(subscriptionPrices).where(and(eq(subscriptionPrices.subscriptionId, id), isNull(subscriptionPrices.effectiveTo))).for("update");
  if (!open) throw new DomainError("conflict", "This subscription has no current price.");
  // A price nobody has been charged yet can be replaced from its own first day. Its row then closes with an empty range:
  // it stays in the history and no billing date can match it.
  const [term] = await tx.select({ tz: subscriptionTerms.billingTimezone }).from(subscriptionTerms).where(and(eq(subscriptionTerms.subscriptionId, id), isNull(subscriptionTerms.effectiveTo)));
  const replacesUnused = input.effectiveFrom === open.effectiveFrom && open.effectiveFrom >= todayInTz(term?.tz ?? "UTC", now);
  if (input.effectiveFrom <= open.effectiveFrom && !replacesUnused) throw new DomainError("invalid", `The new price must start after ${formatDate(open.effectiveFrom)}, when the current price took effect.`);
  if (toDecimal(open.amount).eq(toDecimal(amount)) && open.currencyCode === currency) throw new DomainError("invalid", "That's the current price.");
  await tx.update(subscriptionPrices).set({ effectiveTo: addDaysIso(input.effectiveFrom, -1) }).where(eq(subscriptionPrices.id, open.id));
  await tx.insert(subscriptionPrices).values({
    organizationId: actor.organizationId, subscriptionId: id, amount, currencyCode: currency,
    effectiveFrom: input.effectiveFrom, changeReason: clean(input.reason, 500), createdBy: actor.userId,
  });
  const increased = open.currencyCode === currency && toDecimal(amount).gt(toDecimal(open.amount));
  await writeAudit(tx, auditActor(actor), {
    action: "subscription.price_change", resourceType: "subscription", resourceId: id,
    before: { amount: open.amount, currency: open.currencyCode }, after: { amount, currency, effectiveFrom: input.effectiveFrom },
  });
  await syncRenewals(tx, actor.organizationId, id);
  return { increased };
}

/** Terms history: closes the open term and opens a new one from `effectiveFrom`. */
export async function changeTerms(actor: Actor, id: string, input: TermsInput & { effectiveFrom: string }): Promise<void> {
  assertCan(actor, "subscription:write");
  assertIsoDate(input.effectiveFrom, "Effective date");
  const terms = validateTerms(input);
  if (terms.anchorDate < input.effectiveFrom) throw new DomainError("invalid", "The first billing date under the new terms can't be before they take effect.");
  await db.transaction(async (tx) => {
    const sub = await loadForUpdate(tx, actor, id);
    if (sub.status === "archived" || sub.status === "cancelled") throw new DomainError("conflict", "Terms can't change on a cancelled or archived subscription.");
    const [open] = await tx.select().from(subscriptionTerms).where(and(eq(subscriptionTerms.subscriptionId, id), isNull(subscriptionTerms.effectiveTo))).for("update");
    if (!open) throw new DomainError("conflict", "This subscription has no current terms.");
    if (input.effectiveFrom <= open.effectiveFrom) throw new DomainError("invalid", `New terms must start after ${formatDate(open.effectiveFrom)}.`);
    await tx.update(subscriptionTerms).set({ effectiveTo: addDaysIso(input.effectiveFrom, -1) }).where(eq(subscriptionTerms.id, open.id));
    await tx.insert(subscriptionTerms).values({ organizationId: actor.organizationId, subscriptionId: id, ...terms, effectiveFrom: input.effectiveFrom, createdBy: actor.userId });
    await writeAudit(tx, auditActor(actor), { action: "subscription.terms_change", resourceType: "subscription", resourceId: id, before: open, after: { ...terms, effectiveFrom: input.effectiveFrom } });
    await syncRenewals(tx, actor.organizationId, id);
  });
}

// ── Lifecycle ────────────────────────────────────────────────────────────────
type Status = "trial" | "active" | "paused" | "cancelled" | "expired" | "archived";
const TRANSITIONS: Record<Status, Status[]> = {
  trial: ["active", "paused", "cancelled"],
  active: ["paused", "cancelled", "expired"],
  paused: ["active", "cancelled"],
  cancelled: ["archived", "active"],
  expired: ["archived", "active"],
  archived: ["cancelled", "expired"], // restore returns it to its terminal state
};

export type LifecycleAction =
  | { type: "activate" }
  | { type: "pause"; resumeDate?: string | null }
  | { type: "resume" }
  | { type: "cancel"; effectiveDate: string; reason?: string | null }
  | { type: "reactivate" }
  | { type: "archive" }
  | { type: "restore" };

export async function changeLifecycle(actor: Actor, id: string, action: LifecycleAction): Promise<void> {
  assertCan(actor, "subscription:write");
  await db.transaction((tx) => changeLifecycleTx(tx, actor, id, action));
}

/** Permission is the caller's job: deciding not to renew also cancels. */
export async function changeLifecycleTx(tx: DbOrTx, actor: Actor, id: string, action: LifecycleAction): Promise<void> {
  const before = await loadForUpdate(tx, actor, id);
  const from = before.status as Status;
  let to: Status;
  const patch: Partial<typeof subscriptions.$inferInsert> = { updatedAt: new Date() };
  switch (action.type) {
    case "activate": to = "active"; patch.trialEndDate = null; break;
    case "pause":
      to = "paused"; assertIsoDate(action.resumeDate, "Resume date");
      patch.pausedAt = new Date(); patch.resumeDate = action.resumeDate ?? null; break;
    case "resume": to = "active"; patch.pausedAt = null; patch.resumeDate = null; break;
    case "cancel":
      to = "cancelled"; assertIsoDate(action.effectiveDate, "Cancellation date");
      patch.cancelledAt = new Date(); patch.cancellationEffectiveDate = action.effectiveDate;
      if (action.reason) patch.notes = [before.notes, `Cancelled: ${clean(action.reason, 500)}`].filter(Boolean).join("\n");
      break;
    case "reactivate": to = "active"; patch.cancelledAt = null; patch.cancellationEffectiveDate = null; break;
    case "archive": to = "archived"; patch.archivedAt = new Date(); break;
    case "restore": to = before.cancellationEffectiveDate ? "cancelled" : "expired"; patch.archivedAt = null; break;
  }
  if (from === to || !TRANSITIONS[from].includes(to)) {
    throw new DomainError("conflict", `A ${from} subscription can't be moved to ${to}.`);
  }
  if (action.type === "archive" && from !== "cancelled" && from !== "expired") throw new DomainError("conflict", "Cancel the subscription before archiving it.");
  await tx.update(subscriptions).set({ ...patch, status: to }).where(eq(subscriptions.id, id));
  await writeAudit(tx, auditActor(actor), { action: `subscription.${action.type}`, resourceType: "subscription", resourceId: id, before: { status: from }, after: { status: to, ...patch } });
  await syncRenewals(tx, actor.organizationId, id);
}

export async function getCurrentTermsAndPrice(organizationId: string, subscriptionId: string) {
  const [term] = await db.select().from(subscriptionTerms).where(and(eq(subscriptionTerms.organizationId, organizationId), eq(subscriptionTerms.subscriptionId, subscriptionId), isNull(subscriptionTerms.effectiveTo)));
  const [price] = await db.select().from(subscriptionPrices).where(and(eq(subscriptionPrices.organizationId, organizationId), eq(subscriptionPrices.subscriptionId, subscriptionId), isNull(subscriptionPrices.effectiveTo)));
  return { term: term ?? null, price: price ?? null };
}

export async function getPriceHistory(organizationId: string, subscriptionId: string) {
  return db.select().from(subscriptionPrices).where(and(eq(subscriptionPrices.organizationId, organizationId), eq(subscriptionPrices.subscriptionId, subscriptionId))).orderBy(desc(subscriptionPrices.effectiveFrom), desc(subscriptionPrices.createdAt));
}
