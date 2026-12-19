import "server-only";
import { and, desc, eq, gte, isNull, like, lt, or } from "drizzle-orm";
import { db } from "@/db";
import { auditEvents, memberships, users } from "@/db/schema";
import { AUDIT_AREAS } from "@/lib/audit-labels";
import { addDaysIso } from "@/lib/dates";
import { isUuid } from "@/lib/security/validation";

export const AUDIT_PAGE = 50;
export type AuditFilters = { area?: string; who?: string; from?: string; to?: string; page?: number };
const isDay = (v?: string): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
/** First instant of a day in a time zone. */
export function startOfDay(day: string, timeZone: string): Date {
  const utc = new Date(`${day}T00:00:00Z`);
  const offset = (at: Date) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(at).map((x) => [x.type, x.value]));
    return Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`) - at.getTime();
  };
  return new Date(utc.getTime() - offset(new Date(utc.getTime() - offset(utc))));
}

/** Newest first. Always limited to one organization; events without one (unknown e-mail at sign-in) aren't shown. */
export async function listAuditEvents(org: string, timeZone: string, f: AuditFilters) {
  const area = f.area ? AUDIT_AREAS[f.area] : undefined, page = Math.max(1, Math.min(10_000, Math.trunc(f.page || 1)));
  const rows = await db.select({
    id: auditEvents.id, at: auditEvents.createdAt, action: auditEvents.action, type: auditEvents.resourceType, resourceId: auditEvents.resourceId,
    before: auditEvents.before, after: auditEvents.after, ip: auditEvents.ipAddress, email: auditEvents.actorEmail, name: users.name,
  }).from(auditEvents).leftJoin(users, eq(users.id, auditEvents.actorId)).where(and(
    eq(auditEvents.organizationId, org),
    area && or(...area.prefixes.map((p) => like(auditEvents.action, `${p.replace(/_/g, "\\_")}.%`))),
    f.who === "system" ? isNull(auditEvents.actorId) : isUuid(f.who ?? "") ? eq(auditEvents.actorId, f.who!) : undefined,
    isDay(f.from) ? gte(auditEvents.createdAt, startOfDay(f.from, timeZone)) : undefined,
    isDay(f.to) ? lt(auditEvents.createdAt, startOfDay(addDaysIso(f.to, 1), timeZone)) : undefined,
  )).orderBy(desc(auditEvents.createdAt), desc(auditEvents.id)).limit(AUDIT_PAGE + 1).offset((page - 1) * AUDIT_PAGE);
  return { rows: rows.slice(0, AUDIT_PAGE), page, more: rows.length > AUDIT_PAGE };
}

/** Everyone who is or was a member, for the filter. */
export const listAuditPeople = (org: string) => db.select({ id: users.id, name: users.name }).from(memberships).innerJoin(users, eq(users.id, memberships.userId)).where(eq(memberships.organizationId, org)).orderBy(users.name);
