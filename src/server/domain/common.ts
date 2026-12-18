import { hasPermission, type Permission, type UserRole } from "@/lib/rbac";
import type { AuditActor } from "@/lib/audit";

/** Who is acting. Services receive it explicitly so they're testable without Next.js. */
export type Actor = { userId: string; email: string; organizationId: string; role: UserRole; ip?: string | null };

export class DomainError extends Error {
  constructor(
    public code: "forbidden" | "not_found" | "invalid" | "conflict" | "duplicate",
    message: string,
    public details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export function assertCan(actor: Actor, permission: Permission): void {
  if (!hasPermission(actor.role, permission)) throw new DomainError("forbidden", "You don't have permission to do that.");
}

export const auditActor = (a: Actor): AuditActor => ({ userId: a.userId, email: a.email, organizationId: a.organizationId, ip: a.ip ?? null });

/** True for Postgres unique-violation errors (directly or wrapped by Drizzle). */
export function isUniqueViolation(e: unknown, constraint?: string): boolean {
  const err = e as { code?: string; constraint_name?: string; constraint?: string; cause?: unknown; message?: string };
  const inner = (err?.cause ?? err) as { code?: string; constraint_name?: string; constraint?: string; message?: string };
  const code = inner?.code ?? err?.code;
  if (code !== "23505") return false;
  if (!constraint) return true;
  const name = inner?.constraint_name ?? inner?.constraint ?? "";
  return name === constraint || (inner?.message ?? "").includes(constraint);
}

export const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
export function assertIsoDate(value: string | null | undefined, field: string): void {
  if (value == null) return;
  if (!ISO_DATE.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`)) || new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value) {
    throw new DomainError("invalid", `${field} must be a valid date (YYYY-MM-DD).`);
  }
}

/** ISO 4217 codes known to the runtime (Intl accepts any well-formed code, so we check the list). */
const KNOWN_CURRENCIES = new Set<string>(
  (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("currency") ?? [],
);

export const isKnownCurrency = (c: string) => /^[A-Z]{3}$/.test(c) && (!KNOWN_CURRENCIES.size || KNOWN_CURRENCIES.has(c));

export function assertCurrency(code: string): string {
  const c = (code ?? "").trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(c)) throw new DomainError("invalid", "Currency must be a 3-letter ISO code.");
  if (KNOWN_CURRENCIES.size && !KNOWN_CURRENCIES.has(c)) throw new DomainError("invalid", `Unknown currency ${c}.`);
  return c;
}

export const clean = (s: string | null | undefined, max = 500) => {
  const v = (s ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, max);
  return v.length ? v : null;
};

export function assertTimezone(tz: string): string {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return tz;
  } catch {
    throw new DomainError("invalid", `Unknown timezone ${tz}.`);
  }
}
