import "server-only";
import { redirect } from "next/navigation";
import { hasPermission, type Permission } from "@/lib/rbac";
import { currentSession } from "./session";
import type { SessionContext } from "./service";

export class ForbiddenError extends Error {
  constructor(public permission?: Permission) {
    super(permission ? `Forbidden: missing ${permission}` : "Unauthorized");
  }
}

/**
 * Server actions / route handlers: returns the fully authenticated session (MFA complete)
 * holding `permission`, otherwise throws. Never trust client-side checks.
 */
export async function authorize(permission?: Permission): Promise<SessionContext> {
  const s = await currentSession();
  if (!s || s.mfaPending) throw new ForbiddenError();
  if (permission && !hasPermission(s.role, permission)) throw new ForbiddenError(permission);
  return s;
}

/** Pages: redirects instead of throwing. */
export async function requirePageSession(permission?: Permission): Promise<SessionContext> {
  const s = await currentSession();
  if (!s) redirect("/login");
  if (s.mfaPending) redirect(s.mfaEnabled ? "/login/mfa" : "/setup-mfa");
  if (permission && !hasPermission(s.role, permission)) redirect("/?denied=1");
  return s;
}

export function can(s: Pick<SessionContext, "role">, permission: Permission): boolean {
  return hasPermission(s.role, permission);
}
