"use server";
import { refresh } from "next/cache";
import { actor, fail, ok, type ActionState } from "./runtime";
import { AuthError, changePassword, forgetDevices, renewRecoveryCodes } from "@/lib/auth/service";
import { requestMeta, sessionToken, setSessionCookie } from "@/lib/auth/session";

/** One of your own remembered devices, or "all" of them. */
export async function forgetDeviceAction(deviceId: string): Promise<ActionState> {
  try { await forgetDevices(await actor(), deviceId); } catch (e) { return fail(e); }
  refresh();
  return ok("Removed.");
}

/** Your own password. Other browsers are signed out; this one gets a new session. */
export async function changePasswordAction(_: ActionState, f: FormData): Promise<ActionState> {
  const current = String(f.get("current") ?? ""), next = String(f.get("password") ?? "");
  try {
    await actor();
    if (next !== String(f.get("confirm") ?? "")) return { error: "The new passwords don't match.", at: Date.now() };
    await setSessionCookie(await changePassword((await sessionToken()) ?? "", current, next, await requestMeta()));
  } catch (e) {
    return e instanceof AuthError ? { error: e.message, at: Date.now() } : fail(e);
  }
  refresh();
  return ok("Password changed.");
}

/** Your own new recovery codes, shown once. */
export async function renewRecoveryCodesAction(_: ActionState, f: FormData): Promise<ActionState> {
  try {
    await actor();
    const codes = await renewRecoveryCodes((await sessionToken()) ?? "", String(f.get("code") ?? "").slice(0, 10), await requestMeta());
    refresh();
    return ok("New recovery codes made. The old ones no longer work.", { codes });
  } catch (e) {
    return e instanceof AuthError ? { error: e.message, at: Date.now() } : fail(e);
  }
}
