import { and, eq, ne, sql, asc, inArray } from "drizzle-orm";
import { db, type DbOrTx } from "@/db";
import { vendors, vendorAliases, categories, subscriptions } from "@/db/schema";
import { writeAudit } from "@/lib/audit";
import { type Actor, DomainError, assertCan, auditActor, assertCurrency, clean, isUniqueViolation } from "./common";

const LEGAL_SUFFIXES = new Set([
  "inc", "incorporated", "llc", "ltd", "limited", "plc", "gmbh", "corp", "corporation", "co", "company",
  "pvt", "private", "sa", "sas", "bv", "ag", "oy", "ab", "srl", "spa", "pty", "lp", "llp", "the",
]);

/** "Figma, Inc." → "figma"; "Amazon Web Services EMEA SARL" → "amazon web services emea sarl". */
export function normalizeVendorName(name: string): string {
  const words = name
    .normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  while (words.length > 1 && LEGAL_SUFFIXES.has(words[words.length - 1]!)) words.pop();
  while (words.length > 1 && words[0] === "the") words.shift();
  return words.join(" ");
}

export type VendorInput = {
  name: string;
  website?: string | null;
  billingEmail?: string | null;
  billingCountry?: string | null;
  defaultCurrency: string;
  taxReference?: string | null;
  defaultCategoryId?: string | null;
  notes?: string | null;
  aliases?: string[];
};

async function assertNameFree(tx: DbOrTx, org: string, normalized: string, exceptVendorId?: string) {
  const v = await tx.select({ id: vendors.id, name: vendors.name }).from(vendors)
    .where(and(eq(vendors.organizationId, org), eq(vendors.normalizedName, normalized), exceptVendorId ? ne(vendors.id, exceptVendorId) : undefined)).limit(1);
  if (v[0]) throw new DomainError("duplicate", `A vendor named "${v[0].name}" already exists.`, { vendorId: v[0].id });
  const a = await tx.select({ vendorId: vendorAliases.vendorId, alias: vendorAliases.alias }).from(vendorAliases)
    .where(and(eq(vendorAliases.organizationId, org), eq(vendorAliases.normalizedAlias, normalized))).limit(1);
  if (a[0] && a[0].vendorId !== exceptVendorId) throw new DomainError("duplicate", `"${a[0].alias}" is already an alias of another vendor.`, { vendorId: a[0].vendorId });
}

async function assertCategory(tx: DbOrTx, org: string, categoryId: string | null | undefined) {
  if (!categoryId) return;
  const [c] = await tx.select({ id: categories.id }).from(categories).where(and(eq(categories.id, categoryId), eq(categories.organizationId, org)));
  if (!c) throw new DomainError("invalid", "Category not found.");
}

function validateWebsite(url: string | null): string | null {
  if (!url) return null;
  const withScheme = /^https?:\/\//i.test(url) ? url : `https://${url}`;
  try {
    const u = new URL(withScheme);
    if (!/^https?:$/.test(u.protocol)) throw new Error();
    return u.toString().replace(/\/$/, "");
  } catch {
    throw new DomainError("invalid", "Website must be a valid URL.");
  }
}

function validateEmail(email: string | null): string | null {
  if (!email) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new DomainError("invalid", "Billing email is not valid.");
  return email.toLowerCase();
}

export async function createVendor(actor: Actor, input: VendorInput): Promise<{ id: string }> {
  assertCan(actor, "vendor:write");
  const name = clean(input.name, 200);
  if (!name) throw new DomainError("invalid", "Vendor name is required.");
  const normalized = normalizeVendorName(name);
  if (!normalized) throw new DomainError("invalid", "Vendor name must contain letters or numbers.");
  const currency = assertCurrency(input.defaultCurrency);
  const org = actor.organizationId;

  try {
    return await db.transaction(async (tx) => {
      await assertNameFree(tx, org, normalized);
      await assertCategory(tx, org, input.defaultCategoryId);
      const [v] = await tx.insert(vendors).values({
        organizationId: org, name, normalizedName: normalized,
        website: validateWebsite(clean(input.website, 300)), billingEmail: validateEmail(clean(input.billingEmail, 254)),
        billingCountry: clean(input.billingCountry, 2)?.toUpperCase() ?? null, defaultCurrency: currency,
        taxReference: clean(input.taxReference, 100), defaultCategoryId: input.defaultCategoryId ?? null, notes: clean(input.notes, 4000),
      }).returning();
      for (const alias of input.aliases ?? []) await addAliasTx(tx, actor, v!.id, alias);
      await writeAudit(tx, auditActor(actor), { action: "vendor.create", resourceType: "vendor", resourceId: v!.id, after: v });
      return { id: v!.id };
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new DomainError("duplicate", "A vendor with this name already exists.");
    throw e;
  }
}

export async function updateVendor(actor: Actor, vendorId: string, input: VendorInput): Promise<void> {
  assertCan(actor, "vendor:write");
  const name = clean(input.name, 200);
  if (!name) throw new DomainError("invalid", "Vendor name is required.");
  const normalized = normalizeVendorName(name);
  const org = actor.organizationId;
  await db.transaction(async (tx) => {
    const [before] = await tx.select().from(vendors).where(and(eq(vendors.id, vendorId), eq(vendors.organizationId, org))).for("update");
    if (!before) throw new DomainError("not_found", "Vendor not found.");
    await assertNameFree(tx, org, normalized, vendorId);
    await assertCategory(tx, org, input.defaultCategoryId);
    const [after] = await tx.update(vendors).set({
      name, normalizedName: normalized, website: validateWebsite(clean(input.website, 300)),
      billingEmail: validateEmail(clean(input.billingEmail, 254)), billingCountry: clean(input.billingCountry, 2)?.toUpperCase() ?? null,
      defaultCurrency: assertCurrency(input.defaultCurrency), taxReference: clean(input.taxReference, 100),
      defaultCategoryId: input.defaultCategoryId ?? null, notes: clean(input.notes, 4000), updatedAt: new Date(),
    }).where(eq(vendors.id, vendorId)).returning();
    await writeAudit(tx, auditActor(actor), { action: "vendor.update", resourceType: "vendor", resourceId: vendorId, before, after });
  });
}

export async function setVendorArchived(actor: Actor, vendorId: string, archived: boolean): Promise<void> {
  assertCan(actor, "vendor:write");
  await db.transaction(async (tx) => {
    if (archived) {
      const [live] = await tx.select({ n: sql<number>`COUNT(*)`.mapWith(Number) }).from(subscriptions)
        .where(and(eq(subscriptions.vendorId, vendorId), eq(subscriptions.organizationId, actor.organizationId), inArray(subscriptions.status, ["trial", "active", "paused"])));
      if ((live?.n ?? 0) > 0) throw new DomainError("conflict", "This vendor has active subscriptions. Cancel them before archiving the vendor.");
    }
    const [v] = await tx.update(vendors).set({ status: archived ? "archived" : "active", updatedAt: new Date() })
      .where(and(eq(vendors.id, vendorId), eq(vendors.organizationId, actor.organizationId))).returning({ id: vendors.id });
    if (!v) throw new DomainError("not_found", "Vendor not found.");
    await writeAudit(tx, auditActor(actor), { action: archived ? "vendor.archive" : "vendor.restore", resourceType: "vendor", resourceId: vendorId });
  });
}

async function addAliasTx(tx: DbOrTx, actor: Actor, vendorId: string, aliasRaw: string) {
  const alias = clean(aliasRaw, 200);
  if (!alias) return;
  const normalized = normalizeVendorName(alias);
  const [own] = await tx.select({ n: vendors.normalizedName }).from(vendors).where(eq(vendors.id, vendorId));
  if (own?.n === normalized) return; // same as the vendor's own name
  await assertNameFree(tx, actor.organizationId, normalized, vendorId);
  await tx.insert(vendorAliases).values({ organizationId: actor.organizationId, vendorId, alias, normalizedAlias: normalized })
    .onConflictDoNothing();
}

export async function addVendorAlias(actor: Actor, vendorId: string, alias: string): Promise<void> {
  assertCan(actor, "vendor:write");
  await db.transaction(async (tx) => {
    const [v] = await tx.select({ id: vendors.id }).from(vendors).where(and(eq(vendors.id, vendorId), eq(vendors.organizationId, actor.organizationId)));
    if (!v) throw new DomainError("not_found", "Vendor not found.");
    await addAliasTx(tx, actor, vendorId, alias);
    await writeAudit(tx, auditActor(actor), { action: "vendor.alias_add", resourceType: "vendor", resourceId: vendorId, after: { alias } });
  });
}

export async function removeVendorAlias(actor: Actor, aliasId: string): Promise<void> {
  assertCan(actor, "vendor:write");
  await db.transaction(async (tx) => {
    const [a] = await tx.delete(vendorAliases).where(and(eq(vendorAliases.id, aliasId), eq(vendorAliases.organizationId, actor.organizationId))).returning();
    if (!a) throw new DomainError("not_found", "Alias not found.");
    await writeAudit(tx, auditActor(actor), { action: "vendor.alias_remove", resourceType: "vendor", resourceId: a.vendorId, before: { alias: a.alias } });
  });
}

/** Exact match on normalized vendor name or alias (used by invoice extraction). */
export async function matchVendor(organizationId: string, rawName: string): Promise<{ id: string; name: string } | null> {
  const n = normalizeVendorName(rawName);
  if (!n) return null;
  const [v] = await db.select({ id: vendors.id, name: vendors.name }).from(vendors)
    .where(and(eq(vendors.organizationId, organizationId), eq(vendors.normalizedName, n))).limit(1);
  if (v) return v;
  const [a] = await db.select({ id: vendors.id, name: vendors.name }).from(vendorAliases)
    .innerJoin(vendors, eq(vendors.id, vendorAliases.vendorId))
    .where(and(eq(vendorAliases.organizationId, organizationId), eq(vendorAliases.normalizedAlias, n))).limit(1);
  return a ?? null;
}

export async function listVendorOptions(organizationId: string, includeIds: string[] = []) {
  return db.select({ id: vendors.id, name: vendors.name, defaultCurrency: vendors.defaultCurrency, defaultCategoryId: vendors.defaultCategoryId })
    .from(vendors)
    .where(and(eq(vendors.organizationId, organizationId),
      includeIds.length ? sql`(${vendors.status} = 'active' OR ${inArray(vendors.id, includeIds)})` : eq(vendors.status, "active")))
    .orderBy(asc(vendors.name));
}
