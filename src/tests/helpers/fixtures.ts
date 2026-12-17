import { randomUUID } from "node:crypto";
import * as s from "@/db/schema";
import type { DB } from "@/db";
import type { UserRole } from "@/lib/rbac";
import type { Actor } from "@/server/domain/common";

/** Synthetic org with one member per requested role. No real credentials: the password hash is a placeholder. */
export async function makeOrg(db: DB, roles: UserRole[], opts: { currency?: string } = {}) {
  const slug = `org-${randomUUID().slice(0, 8)}`;
  const [org] = await db.insert(s.organizations).values({ name: slug, slug, baseCurrency: opts.currency ?? "USD" }).returning();
  const actors: Record<string, Actor> = {};
  for (const [i, role] of roles.entries()) {
    const email = `${role}${i}@${slug}.test`;
    const [u] = await db.insert(s.users).values({ email, name: `${role} ${i}`, passwordHash: "placeholder" }).returning();
    await db.insert(s.memberships).values({ organizationId: org!.id, userId: u!.id, role });
    actors[`${role}${roles.slice(0, i).filter((r) => r === role).length || ""}`] = { userId: u!.id, email, organizationId: org!.id, role };
  }
  return { orgId: org!.id, actors };
}
