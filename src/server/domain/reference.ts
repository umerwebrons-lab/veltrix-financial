import { and, eq, isNull, asc, ne } from "drizzle-orm";
import { db, type DbOrTx } from "@/db";
import { categories, departments, costCenters, brands } from "@/db/schema";
import { writeAudit } from "@/lib/audit";
import { type Actor, DomainError, assertCan, auditActor, clean, isUniqueViolation } from "./common";

export const REFERENCE_KINDS = {
  category: { table: categories, label: "Category" },
  department: { table: departments, label: "Department" },
  cost_center: { table: costCenters, label: "Cost center" },
  brand: { table: brands, label: "Brand" },
} as const;
export type ReferenceKind = keyof typeof REFERENCE_KINDS;

type AnyRefTable = typeof categories | typeof departments | typeof costCenters | typeof brands;
const tableOf = (kind: ReferenceKind) => REFERENCE_KINDS[kind].table as AnyRefTable;

export async function listReference(organizationId: string, kind: ReferenceKind, opts: { includeArchived?: boolean } = {}) {
  const t = tableOf(kind);
  return db.select({ id: t.id, name: t.name, archivedAt: t.archivedAt }).from(t)
    .where(and(eq(t.organizationId, organizationId), opts.includeArchived ? undefined : isNull(t.archivedAt)))
    .orderBy(asc(t.name));
}

export async function createReference(actor: Actor, kind: ReferenceKind, input: { name: string; code?: string | null; color?: string | null }): Promise<{ id: string }> {
  assertCan(actor, "vendor:write"); // finance operators+ maintain reference data
  const name = clean(input.name, 120);
  if (!name) throw new DomainError("invalid", `${REFERENCE_KINDS[kind].label} name is required.`);
  const t = tableOf(kind);
  const values: Record<string, unknown> = { organizationId: actor.organizationId, name };
  if ((kind === "department" || kind === "cost_center") && input.code) values["code"] = clean(input.code, 40);
  if (kind === "category" && input.color && /^#[0-9a-f]{6}$/i.test(input.color)) values["color"] = input.color;
  try {
    return await db.transaction(async (tx) => {
      const [row] = await tx.insert(t).values(values as never).returning({ id: t.id });
      await writeAudit(tx, auditActor(actor), { action: `${kind}.create`, resourceType: kind, resourceId: row!.id, after: values });
      return row!;
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new DomainError("duplicate", `${REFERENCE_KINDS[kind].label} "${name}" already exists.`);
    throw e;
  }
}

export async function renameReference(actor: Actor, kind: ReferenceKind, id: string, nameRaw: string): Promise<void> {
  assertCan(actor, "vendor:write");
  const name = clean(nameRaw, 120);
  if (!name) throw new DomainError("invalid", "Name is required.");
  const t = tableOf(kind);
  const [clash] = await db.select({ id: t.id }).from(t).where(and(eq(t.organizationId, actor.organizationId), eq(t.name, name), ne(t.id, id)));
  if (clash) throw new DomainError("duplicate", `"${name}" already exists.`);
  await db.transaction(async (tx) => {
    const [row] = await tx.update(t).set({ name, updatedAt: new Date() } as never)
      .where(and(eq(t.id, id), eq(t.organizationId, actor.organizationId))).returning({ id: t.id });
    if (!row) throw new DomainError("not_found", "Not found.");
    await writeAudit(tx, auditActor(actor), { action: `${kind}.rename`, resourceType: kind, resourceId: id, after: { name } });
  });
}

/** Archive hides from pickers; existing records keep their reference (history is preserved). */
export async function setReferenceArchived(actor: Actor, kind: ReferenceKind, id: string, archived: boolean): Promise<void> {
  assertCan(actor, "vendor:write");
  const t = tableOf(kind);
  await db.transaction(async (tx) => {
    const [row] = await tx.update(t).set({ archivedAt: archived ? new Date() : null } as never)
      .where(and(eq(t.id, id), eq(t.organizationId, actor.organizationId))).returning({ id: t.id });
    if (!row) throw new DomainError("not_found", "Not found.");
    await writeAudit(tx, auditActor(actor), { action: `${kind}.${archived ? "archive" : "restore"}`, resourceType: kind, resourceId: id });
  });
}

/** Verifies an optional reference id belongs to the org. */
export async function assertReference(organizationId: string, kind: ReferenceKind, id: string | null | undefined, conn: DbOrTx = db): Promise<void> {
  if (!id) return;
  const t = tableOf(kind);
  const [row] = await conn.select({ id: t.id }).from(t).where(and(eq(t.id, id), eq(t.organizationId, organizationId)));
  if (!row) throw new DomainError("invalid", `${REFERENCE_KINDS[kind].label} not found.`);
}
