"use server";
import { redirect } from "next/navigation";
import QRCode from "qrcode";
import { z } from "zod";
import {
  login, verifyMfa, beginMfaEnrollment, confirmMfaEnrollment, acceptInvitation, logout, AuthError,
} from "@/lib/auth/service";
import { setSessionCookie, clearSessionCookie, sessionToken, requestMeta, currentSession } from "@/lib/auth/session";

export type FormState = { error?: string; recoveryCodes?: string[]; email?: string } | undefined;

const msg = (e: unknown) => (e instanceof AuthError ? e.message : "Something went wrong. Try again.");

export async function loginAction(_: FormState, form: FormData): Promise<FormState> {
  const parsed = z.object({ email: z.string().email().max(254), password: z.string().min(1).max(256) }).safeParse({
    email: form.get("email"), password: form.get("password"),
  });
  const email = String(form.get("email") ?? "").slice(0, 254);
  if (!parsed.success) return { error: "Enter your email and password.", email };
  let mfaPending: boolean;
  try {
    const r = await login({ ...parsed.data, ...(await requestMeta()) });
    await setSessionCookie(r.token);
    mfaPending = r.mfaPending;
  } catch (e) {
    return { error: msg(e), email };
  }
  if (mfaPending) {
    const s = await currentSession();
    redirect(s?.mfaEnabled ? "/login/mfa" : "/setup-mfa");
  }
  redirect("/");
}

export async function mfaAction(_: FormState, form: FormData): Promise<FormState> {
  const code = String(form.get("code") ?? "").slice(0, 20);
  try {
    const token = await verifyMfa((await sessionToken()) ?? "", code, await requestMeta());
    await setSessionCookie(token);
  } catch (e) {
    return { error: msg(e) };
  }
  redirect("/");
}

export async function startMfaSetup(): Promise<{ secret: string; qrSvg: string } | { error: string }> {
  try {
    const { secret, uri } = await beginMfaEnrollment((await sessionToken()) ?? "");
    const qrSvg = await QRCode.toString(uri, { type: "svg", margin: 0, color: { dark: "#0F172A", light: "#FFFFFF" } });
    return { secret, qrSvg };
  } catch (e) {
    return { error: msg(e) };
  }
}

export async function confirmMfaAction(_: FormState, form: FormData): Promise<FormState> {
  try {
    const r = await confirmMfaEnrollment((await sessionToken()) ?? "", String(form.get("code") ?? "").slice(0, 10), await requestMeta());
    await setSessionCookie(r.token);
    return { recoveryCodes: r.recoveryCodes };
  } catch (e) {
    return { error: msg(e) };
  }
}

export async function acceptInviteAction(_: FormState, form: FormData): Promise<FormState> {
  const token = String(form.get("token") ?? "");
  const password = String(form.get("password") ?? "");
  if (form.get("confirm") !== null && form.get("confirm") !== password) return { error: "Passwords don't match." };
  try {
    const r = await acceptInvitation({ token, name: String(form.get("name") ?? ""), password, ...(await requestMeta()) });
    await setSessionCookie(r.token);
  } catch (e) {
    return { error: msg(e) };
  }
  const s = await currentSession();
  redirect(s?.mfaPending ? (s.mfaEnabled ? "/login/mfa" : "/setup-mfa") : "/");
}

export async function logoutAction(): Promise<void> {
  await logout(await sessionToken());
  await clearSessionCookie();
  redirect("/login");
}
