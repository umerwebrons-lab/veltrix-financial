"use server";
import { redirect } from "next/navigation";
import { refresh } from "next/cache";
import { actor, bool, fail, int, ok, opt, str, type ActionState } from "./runtime";
import { createWebAsset, deleteWebAsset, renewWebAsset, updateWebAsset, type WebAssetInput } from "@/server/domain/web-assets";
import { formatDate } from "@/lib/dates";

const input = (f: FormData): WebAssetInput => ({
  kind: str(f, "kind"), name: str(f, "name"), status: str(f, "status"), autoRenew: bool(f, "autoRenew"), provider: str(f, "provider"),
  accountUsername: opt(f, "accountUsername"), renewalCost: str(f, "renewalCost"), currency: str(f, "currency"),
  termMonths: (int(f, "termCount") ?? NaN) * (str(f, "termUnit") === "year" ? 12 : 1), expiresOn: str(f, "expiresOn"), notes: opt(f, "notes"),
});

export async function createWebAssetAction(_: ActionState, f: FormData): Promise<ActionState> {
  const again = str(f, "then") === "another";
  try { await createWebAsset(await actor("subscription:write"), input(f)); } catch (e) { return fail(e); }
  if (!again) redirect("/domains");
  refresh();
  return ok(`${str(f, "name")} added.`);
}

export async function updateWebAssetAction(id: string, _: ActionState, f: FormData): Promise<ActionState> {
  try { await updateWebAsset(await actor("subscription:write"), id, input(f)); } catch (e) { return fail(e); }
  redirect("/domains");
}

export async function renewWebAssetAction(id: string, from: string, _: ActionState, f: FormData): Promise<ActionState> {
  let date: string;
  try {
    date = (await renewWebAsset(await actor("subscription:write"), id, { from, expiresOn: str(f, "expiresOn"), renewalCost: str(f, "renewalCost") })).expiresOn;
  } catch (e) { return fail(e); }
  refresh();
  return ok(`Renewed until ${formatDate(date)}.`);
}

export async function deleteWebAssetAction(id: string, backToList: boolean, _: ActionState, _f: FormData): Promise<ActionState> {
  try { await deleteWebAsset(await actor("subscription:write"), id); } catch (e) { return fail(e); }
  if (backToList) redirect("/domains");
  refresh();
  return ok("Deleted.");
}
