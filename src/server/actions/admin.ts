"use server";
import { refresh } from "next/cache";
import { headers } from "next/headers";
import { actor, fail, ok, str, bool, opt, type ActionState } from "./runtime";
import { inviteMember, changeMemberRole, setMemberSuspended, revokeInvitation, resetMemberMfa } from "@/server/domain/team";
import { updateOrganizationSettings } from "@/server/domain/settings";
import { createReference, renameReference, setReferenceArchived, REFERENCE_KINDS, type ReferenceKind } from "@/server/domain/reference";
import { DomainError } from "@/server/domain/common";

async function appUrl(): Promise<string> {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, "");
  const h = await headers();
  return `${h.get("x-forwarded-proto") ?? "http"}://${h.get("host")}`;
}

export async function inviteAction(_: ActionState, f: FormData): Promise<ActionState> {
  try {
    const { token, email } = await inviteMember(await actor("team:manage"), { email: str(f, "email"), role: str(f, "role") });
    refresh();
    // Shown once; only the hash is stored.
    const message = { sent: "Invitation e-mailed.", failed: "Invitation created, but the e-mail couldn't be sent. Copy the link instead.", off: "Invitation created. Copy the link now, it won't be shown again." }[email];
    return ok(message, { inviteUrl: `${await appUrl()}/invite/${token}`, emailed: email === "sent" });
  } catch (e) { return fail(e); }
}

export async function revokeInviteAction(id: string, _: ActionState, _f: FormData): Promise<ActionState> {
  try { await revokeInvitation(await actor("team:manage"), id); } catch (e) { return fail(e); }
  refresh();
  return ok("Invitation revoked.");
}

export async function changeRoleAction(userId: string, _: ActionState, f: FormData): Promise<ActionState> {
  try { await changeMemberRole(await actor("team:manage"), userId, str(f, "role")); } catch (e) { return fail(e); }
  refresh();
  return ok("Role updated. They'll be asked to sign in again.");
}

export async function suspendAction(userId: string, suspended: boolean, _: ActionState, _f: FormData): Promise<ActionState> {
  try { await setMemberSuspended(await actor("team:manage"), userId, suspended); } catch (e) { return fail(e); }
  refresh();
  return ok(suspended ? "Access suspended." : "Access restored.");
}

export async function resetMfaAction(userId: string, _: ActionState, _f: FormData): Promise<ActionState> {
  try { await resetMemberMfa(await actor("team:manage"), userId); } catch (e) { return fail(e); }
  refresh();
  return ok("Two-step verification reset. They'll set it up again when they next sign in.");
}

export async function updateSettingsAction(_: ActionState, f: FormData): Promise<ActionState> {
  try {
    await updateOrganizationSettings(await actor("settings:write"), {
      name: str(f, "name"), baseCurrency: str(f, "baseCurrency"), timezone: str(f, "timezone"), requireMfa: bool(f, "requireMfa"),
      invoicesArrivePaid: bool(f, "invoicesArrivePaid"),
    });
  } catch (e) { return fail(e); }
  refresh();
  return ok("Settings saved.");
}

const kindOf = (k: string): ReferenceKind => {
  if (!(k in REFERENCE_KINDS)) throw new DomainError("invalid", "Unknown list.");
  return k as ReferenceKind;
};

export async function createReferenceAction(kind: string, _: ActionState, f: FormData): Promise<ActionState> {
  try { await createReference(await actor("vendor:write"), kindOf(kind), { name: str(f, "name"), color: opt(f, "color") }); } catch (e) { return fail(e); }
  refresh();
  return ok("Added.");
}

export async function renameReferenceAction(kind: string, id: string, _: ActionState, f: FormData): Promise<ActionState> {
  try { await renameReference(await actor("vendor:write"), kindOf(kind), id, str(f, "name")); } catch (e) { return fail(e); }
  refresh();
  return ok("Renamed.");
}

export async function archiveReferenceAction(kind: string, id: string, archived: boolean, _: ActionState, _f: FormData): Promise<ActionState> {
  try { await setReferenceArchived(await actor("vendor:write"), kindOf(kind), id, archived); } catch (e) { return fail(e); }
  refresh();
  return ok(archived ? "Archived." : "Restored.");
}
