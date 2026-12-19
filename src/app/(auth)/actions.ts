"use server";
import { after } from "next/server";
import { redirect } from "next/navigation";
import QRCode from "qrcode";
import { z } from "zod";
import {
  login, verifyMfa, beginMfaEnrollment, confirmMfaEnrollment, acceptInvitation, logout, rememberDevice, requestPasswordReset, resetPassword, AuthError,
} from "@/lib/auth/service";
import { deviceToken, setDeviceCookie, setSessionCookie, clearSessionCookie, sessionToken, requestMeta, currentSession } from "@/lib/auth/session";
import { getMailer, resetMail } from "@/lib/mailer";
import { log } from "@/lib/logger";
import { rateLimit } from "@/lib/security/rate-limit";

export type FormState = { error?: string; recoveryCodes?: string[]; email?: string; sentTo?: string } | undefined;

const msg = (e: unknown) => (e instanceof AuthError ? e.message : "Something went wrong. Try again.");

export async function loginAction(_: FormState, form: FormData): Promise<FormState> {
  const parsed = z.object({ email: z.string().email().max(254), password: z.string().min(1).max(256) }).safeParse({
    email: form.get("email"), password: form.get("password"),
  });
  const email = String(form.get("email") ?? "").slice(0, 254);
  if (!parsed.success) return { error: "Enter your email and password.", email };
  let mfaPending: boolean;
  try {
    const r = await login({ ...parsed.data, deviceToken: await deviceToken(), ...(await requestMeta()) });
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

/** Keeps the code away from this browser for 30 days, if the person ticked the box. */
async function rememberIfAsked(form: FormData, session: string) {
  if (form.get("remember") !== "on") return;
  // The sign-in itself has already succeeded, so a problem here only means being asked again next time.
  try { await setDeviceCookie(await rememberDevice(session, await deviceToken(), await requestMeta())); } catch { /* not remembered */ }
}

export async function mfaAction(_: FormState, form: FormData): Promise<FormState> {
  const code = String(form.get("code") ?? "").slice(0, 20);
  try {
    const token = await verifyMfa((await sessionToken()) ?? "", code, await requestMeta());
    await setSessionCookie(token);
    await rememberIfAsked(form, token);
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
    await rememberIfAsked(form, r.token);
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

/** Always gives the same answer, and does the work after answering, so neither text nor timing shows who has an account. */
export async function forgotPasswordAction(_: FormState, form: FormData): Promise<FormState> {
  const email = String(form.get("email") ?? "").trim().slice(0, 254);
  if (!z.string().email().safeParse(email).success) return { error: "Enter a valid email address.", email };
  const meta = await requestMeta();
  if (!(await rateLimit(`reset:ask:${meta.ip ?? "unknown"}`, 10, 15 * 60))) return { error: "Too many attempts. Try again later.", email };
  after(async () => {
    try {
      const mailer = getMailer();
      const r = mailer && (await requestPasswordReset(email, meta));
      if (r) await mailer.send(resetMail({ to: r.email, token: r.token }));
    } catch (e) { log.warn("email.reset_failed", { error: e instanceof Error ? e.message : String(e) }); }
  });
  return { sentTo: email };
}

export async function resetPasswordAction(_: FormState, form: FormData): Promise<FormState> {
  const password = String(form.get("password") ?? "");
  if (form.get("confirm") !== password) return { error: "Passwords don't match." };
  try { await resetPassword(String(form.get("token") ?? ""), password, await requestMeta()); } catch (e) { return { error: msg(e) }; }
  await clearSessionCookie();
  redirect("/login?reset=done");
}

export async function logoutAction(): Promise<void> {
  await logout(await sessionToken());
  await clearSessionCookie();
  redirect("/login");
}
