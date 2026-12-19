import { eq, sql } from "drizzle-orm";
import { db, type DbOrTx } from "@/db";
import { budgets, fxRates, organizations, invoices, payments, subscriptionPrices } from "@/db/schema";
import { writeAudit } from "@/lib/audit";
import { type Actor, DomainError, assertCan, auditActor, assertCurrency, assertTimezone, clean } from "./common";

export async function getOrganizationSettings(actor: Actor) {
  assertCan(actor, "settings:read");
  const [org] = await db.select().from(organizations).where(eq(organizations.id, actor.organizationId));
  if (!org) throw new DomainError("not_found", "Organization not found.");
  return { ...org, baseCurrencyLocked: await hasFinancialData(actor.organizationId) };
}

/** Base currency drives every aggregate; once money is recorded it can't silently change meaning. */
async function hasFinancialData(organizationId: string, conn: DbOrTx = db): Promise<boolean> {
  const [r] = await conn.select({
    n: sql<number>`(SELECT COUNT(*) FROM ${invoices} WHERE ${invoices.organizationId} = ${organizationId})
      + (SELECT COUNT(*) FROM ${payments} WHERE ${payments.organizationId} = ${organizationId})
      + (SELECT COUNT(*) FROM ${subscriptionPrices} WHERE ${subscriptionPrices.organizationId} = ${organizationId})
      + (SELECT COUNT(*) FROM ${budgets} WHERE ${budgets.organizationId} = ${organizationId})
      + (SELECT COUNT(*) FROM ${fxRates} WHERE ${fxRates.organizationId} = ${organizationId})`.mapWith(Number),
  }).from(sql`(SELECT 1) AS one`);
  return (r?.n ?? 0) > 0;
}

/**
 * Organization rule: bills are paid first and entered afterwards, so every invoice comes in already paid.
 * The owner sets it; it stands in for verifying those payments one by one.
 */
export async function invoicesArrivePaid(conn: DbOrTx, organizationId: string): Promise<boolean> {
  const [org] = await conn.select({ on: organizations.invoicesArrivePaid }).from(organizations).where(eq(organizations.id, organizationId));
  return org?.on ?? false;
}

export type OrganizationSettings = { name: string; baseCurrency: string; timezone: string; requireMfa: boolean; invoicesArrivePaid: boolean };

export async function updateOrganizationSettings(actor: Actor, input: OrganizationSettings): Promise<void> {
  assertCan(actor, "settings:write");
  const name = clean(input.name, 120);
  if (!name) throw new DomainError("invalid", "Organization name is required.");
  const baseCurrency = assertCurrency(input.baseCurrency);
  const timezone = assertTimezone(input.timezone);
  await db.transaction(async (tx) => {
    const [before] = await tx.select().from(organizations).where(eq(organizations.id, actor.organizationId)).for("update");
    if (!before) throw new DomainError("not_found", "Organization not found.");
    if (before.baseCurrency !== baseCurrency && (await hasFinancialData(actor.organizationId, tx))) {
      throw new DomainError("conflict", "Base currency can't change after financial records exist.");
    }
    const [after] = await tx.update(organizations).set({ name, baseCurrency, timezone, requireMfa: input.requireMfa, invoicesArrivePaid: input.invoicesArrivePaid, updatedAt: new Date() })
      .where(eq(organizations.id, actor.organizationId)).returning();
    await writeAudit(tx, auditActor(actor), { action: "settings.update", resourceType: "organization", resourceId: actor.organizationId, before, after });
  });
}
