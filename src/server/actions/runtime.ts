import "server-only";
import { authorize, ForbiddenError } from "@/lib/auth/guard";
import { requestMeta } from "@/lib/auth/session";
import { DomainError, type Actor } from "@/server/domain/common";
import type { Permission } from "@/lib/rbac";
import { log } from "@/lib/logger";

export type ActionState = { error?: string; ok?: string; at?: number; data?: Record<string, unknown> } | undefined;

/** The authenticated, MFA-complete actor holding `permission`. Services re-check permissions too. */
export async function actor(permission?: Permission): Promise<Actor> {
  const s = await authorize(permission);
  const { ip } = await requestMeta();
  return { userId: s.userId, email: s.email, organizationId: s.organizationId, role: s.role, ip };
}

export function ok(message = "Saved.", data?: Record<string, unknown>): ActionState {
  return { ok: message, at: Date.now(), data };
}

/** Maps errors to user-facing messages. Unknown errors are logged, never shown. */
export function fail(e: unknown): ActionState {
  if (e instanceof DomainError) return { error: e.message, at: Date.now() };
  if (e instanceof ForbiddenError) return { error: "You don't have permission to do that, or your session has ended.", at: Date.now() };
  log.error("action_failed", { error: e instanceof Error ? e.message : String(e) });
  return { error: "Something went wrong. Nothing was saved.", at: Date.now() };
}

// ── FormData helpers ─────────────────────────────────────────────────────────
export const str = (f: FormData, k: string): string => String(f.get(k) ?? "").trim();
export const opt = (f: FormData, k: string): string | null => str(f, k) || null;
export const int = (f: FormData, k: string): number | null => {
  const v = str(f, k);
  if (!v) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
};
export const bool = (f: FormData, k: string): boolean => f.get(k) === "on" || f.get(k) === "true";
