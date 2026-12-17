"use server";
import { redirect } from "next/navigation";
import { refresh } from "next/cache";
import { actor, fail, ok, str, opt, type ActionState } from "./runtime";
import { createVendor, updateVendor, setVendorArchived, addVendorAlias, removeVendorAlias, type VendorInput } from "@/server/domain/vendors";

const vendorInput = (f: FormData): VendorInput => ({
  name: str(f, "name"), website: opt(f, "website"), billingEmail: opt(f, "billingEmail"), billingCountry: opt(f, "billingCountry"),
  defaultCurrency: str(f, "defaultCurrency"), taxReference: opt(f, "taxReference"), defaultCategoryId: opt(f, "defaultCategoryId"),
  notes: opt(f, "notes"),
  aliases: str(f, "aliases").split(/[\n,]/).map((a) => a.trim()).filter(Boolean).slice(0, 20),
});

export async function createVendorAction(_: ActionState, f: FormData): Promise<ActionState> {
  let id: string;
  try {
    id = (await createVendor(await actor("vendor:write"), vendorInput(f))).id;
  } catch (e) { return fail(e); }
  redirect(`/vendors/${id}`);
}

export async function updateVendorAction(id: string, _: ActionState, f: FormData): Promise<ActionState> {
  try {
    await updateVendor(await actor("vendor:write"), id, { ...vendorInput(f), aliases: undefined });
  } catch (e) { return fail(e); }
  refresh();
  return ok("Vendor saved.");
}

export async function setVendorArchivedAction(id: string, archived: boolean, _: ActionState, _f: FormData): Promise<ActionState> {
  try {
    await setVendorArchived(await actor("vendor:write"), id, archived);
  } catch (e) { return fail(e); }
  refresh();
  return ok(archived ? "Vendor archived." : "Vendor restored.");
}

export async function addAliasAction(id: string, _: ActionState, f: FormData): Promise<ActionState> {
  try {
    await addVendorAlias(await actor("vendor:write"), id, str(f, "alias"));
  } catch (e) { return fail(e); }
  refresh();
  return ok("Alias added.");
}

export async function removeAliasAction(aliasId: string, _: ActionState, _f: FormData): Promise<ActionState> {
  try {
    await removeVendorAlias(await actor("vendor:write"), aliasId);
  } catch (e) { return fail(e); }
  refresh();
  return ok("Alias removed.");
}
