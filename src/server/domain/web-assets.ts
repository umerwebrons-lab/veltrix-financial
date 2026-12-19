import { domainToASCII } from "node:url";
import { and, eq } from "drizzle-orm";
import { db, type DbOrTx } from "@/db";
import { webAssets } from "@/db/schema";
import { writeAudit } from "@/lib/audit";
import { moneyString, parseAmount } from "@/lib/money";
import { ASSET_KINDS, ASSET_STATUSES, type AssetKind, type AssetStatus } from "@/lib/web-assets";
import { type Actor, DomainError, assertCan, assertCurrency, assertIsoDate, auditActor, clean, isUniqueViolation } from "./common";

export type WebAssetInput = {
  kind: string; name: string; status: string; autoRenew: boolean; provider: string; accountUsername?: string | null;
  renewalCost: string; currency: string; termMonths: number; expiresOn: string; notes?: string | null;
};

/** "https://Example.com/" → "example.com". Null when it isn't a domain name. */
export function normalizeDomain(raw: string): string | null {
  const name = raw.trim().toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/[/?#].*$/, "").replace(/\.$/, "");
  const ascii = domainToASCII(name);
  return /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/.test(ascii) && !/^[\d.]+$/.test(ascii) ? name : null;
}

function cost(raw: string, currency: string): string {
  const d = parseAmount(raw, currency);
  if (!d) throw new DomainError("invalid", `Enter the renewal cost as an amount in ${currency}.`);
  return moneyString(d, currency);
}

function expiry(value: string): string {
  if (!value) throw new DomainError("invalid", "Enter the expiration or renewal date.");
  assertIsoDate(value, "Expiration date");
  if (value < "2000-01-01" || value > "2100-12-31") throw new DomainError("invalid", "Check the year of the expiration date.");
  return value;
}

function validate(i: WebAssetInput) {
  if (!(ASSET_KINDS as readonly string[]).includes(i.kind)) throw new DomainError("invalid", "Choose domain or hosting.");
  if (!(ASSET_STATUSES as readonly string[]).includes(i.status)) throw new DomainError("invalid", "Choose a status.");
  const name = i.kind === "domain" ? normalizeDomain(i.name) : clean(i.name, 200);
  if (!name) throw new DomainError("invalid", i.kind === "domain" ? "Enter a domain name such as example.com." : "Enter a name for the hosting plan.");
  const provider = clean(i.provider, 120);
  if (!provider) throw new DomainError("invalid", "Enter the provider.");
  if (!Number.isInteger(i.termMonths) || i.termMonths < 1 || i.termMonths > 120) throw new DomainError("invalid", "Tenure must be between 1 month and 10 years.");
  const currencyCode = assertCurrency(i.currency);
  return {
    kind: i.kind as AssetKind, name, status: i.status as AssetStatus, autoRenew: i.autoRenew, provider, accountUsername: clean(i.accountUsername, 200),
    renewalCost: cost(i.renewalCost, currencyCode), currencyCode, termMonths: i.termMonths, expiresOn: expiry(i.expiresOn), notes: clean(i.notes, 2000),
  };
}

const duplicate = (e: unknown, name: string) => (isUniqueViolation(e, "web_assets_domain_uq") ? new DomainError("duplicate", `${name} is already on the list.`) : e);

async function lock(tx: DbOrTx, actor: Actor, id: string) {
  const [row] = await tx.select().from(webAssets).where(and(eq(webAssets.id, id), eq(webAssets.organizationId, actor.organizationId))).for("update");
  if (!row) throw new DomainError("not_found", "This entry doesn't exist any more.");
  return row;
}

export async function createWebAsset(actor: Actor, input: WebAssetInput): Promise<{ id: string }> {
  assertCan(actor, "subscription:write");
  const values = validate(input);
  try {
    return await db.transaction(async (tx) => {
      const [row] = await tx.insert(webAssets).values({ ...values, organizationId: actor.organizationId, createdBy: actor.userId }).returning();
      await writeAudit(tx, auditActor(actor), { action: "web_asset.create", resourceType: "web_asset", resourceId: row!.id, after: row });
      return { id: row!.id };
    });
  } catch (e) { throw duplicate(e, values.name); }
}

export async function updateWebAsset(actor: Actor, id: string, input: WebAssetInput): Promise<void> {
  assertCan(actor, "subscription:write");
  const values = validate(input);
  try {
    await db.transaction(async (tx) => {
      const before = await lock(tx, actor, id);
      const [after] = await tx.update(webAssets).set({ ...values, updatedAt: new Date() }).where(eq(webAssets.id, id)).returning();
      await writeAudit(tx, auditActor(actor), { action: "web_asset.update", resourceType: "web_asset", resourceId: id, before, after });
    });
  } catch (e) { throw duplicate(e, values.name); }
}

/** The plan was renewed at the provider. `from` is the date the user saw, so a repeated click can't add two terms. */
export async function renewWebAsset(actor: Actor, id: string, input: { from: string; expiresOn: string; renewalCost: string }): Promise<{ expiresOn: string }> {
  assertCan(actor, "subscription:write");
  return db.transaction(async (tx) => {
    const before = await lock(tx, actor, id);
    if (before.status === "cancelled") throw new DomainError("conflict", "This entry is cancelled. Set it to active first.");
    if (before.expiresOn !== input.from) throw new DomainError("conflict", "This entry was already updated. Reload the page to see its new date.");
    const expiresOn = expiry(input.expiresOn);
    if (expiresOn <= before.expiresOn) throw new DomainError("invalid", "The new date must be later than the current one.");
    const [after] = await tx.update(webAssets).set({ expiresOn, renewalCost: cost(input.renewalCost, before.currencyCode), status: "active", updatedAt: new Date() })
      .where(eq(webAssets.id, id)).returning();
    await writeAudit(tx, auditActor(actor), { action: "web_asset.renew", resourceType: "web_asset", resourceId: id, before, after });
    return { expiresOn };
  });
}

/** Removes the entry for good. The audit log keeps what it said. */
export async function deleteWebAsset(actor: Actor, id: string): Promise<void> {
  assertCan(actor, "subscription:write");
  await db.transaction(async (tx) => {
    const before = await lock(tx, actor, id);
    await tx.delete(webAssets).where(eq(webAssets.id, id));
    await writeAudit(tx, auditActor(actor), { action: "web_asset.delete", resourceType: "web_asset", resourceId: id, before });
  });
}
