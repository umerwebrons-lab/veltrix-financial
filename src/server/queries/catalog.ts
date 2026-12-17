import "server-only";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { currencies, memberships, users } from "@/db/schema";
import { listReference } from "@/server/domain/reference";

export async function listCurrencies() {
  return db.select({ code: currencies.code, name: currencies.name }).from(currencies).orderBy(asc(currencies.code));
}

export async function listReferenceOptions(org: string) {
  const [cats, depts, ccs, brs] = await Promise.all(
    (["category", "department", "cost_center", "brand"] as const).map((k) => listReference(org, k)),
  );
  const pick = (rows: { id: string; name: string }[]) => rows.map((r) => ({ id: r.id, name: r.name }));
  return { categories: pick(cats!), departments: pick(depts!), costCenters: pick(ccs!), brands: pick(brs!) };
}

export async function listMemberOptions(org: string) {
  return db.select({ id: users.id, name: users.name, email: users.email }).from(memberships).innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.organizationId, org), eq(memberships.status, "active"))).orderBy(asc(users.name));
}
