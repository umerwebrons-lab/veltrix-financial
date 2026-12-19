import "server-only";
import { cookies, headers } from "next/headers";
import { cache } from "react";
import { resolveSession, SESSION_ABSOLUTE_MS, TRUSTED_DEVICE_MS, type SessionContext } from "./service";

export const SESSION_COOKIE = process.env.NODE_ENV === "production" ? "__Host-veltrix_session" : "veltrix_session";

export async function setSessionCookie(token: string): Promise<void> {
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: Math.floor(SESSION_ABSOLUTE_MS / 1000),
  });
}

export async function clearSessionCookie(): Promise<void> {
  (await cookies()).delete(SESSION_COOKIE);
}

export async function sessionToken(): Promise<string | undefined> {
  return (await cookies()).get(SESSION_COOKIE)?.value;
}

export const DEVICE_COOKIE = process.env.NODE_ENV === "production" ? "__Host-veltrix_device" : "veltrix_device";
export async function setDeviceCookie(token: string): Promise<void> {
  (await cookies()).set(DEVICE_COOKIE, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: Math.floor(TRUSTED_DEVICE_MS / 1000) });
}
export async function deviceToken(): Promise<string | undefined> {
  return (await cookies()).get(DEVICE_COOKIE)?.value;
}

/** Per-request memoized session lookup. Returns sessions even when MFA is pending. */
export const currentSession = cache(async (): Promise<SessionContext | null> => resolveSession(await sessionToken()));

export async function requestMeta(): Promise<{ ip: string | null; userAgent: string | null }> {
  const h = await headers();
  const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? h.get("x-real-ip") ?? null;
  return { ip, userAgent: h.get("user-agent") };
}
