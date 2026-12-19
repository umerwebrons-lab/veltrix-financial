"use server";
import { redirect } from "next/navigation";
import { refresh } from "next/cache";
import { actor, fail, ok, opt, str, type ActionState } from "./runtime";
import { changeBudgetLimit, createBudget, setBudgetArchived, updateBudget } from "@/server/domain/budgets";
import { deleteRate, saveRate } from "@/server/domain/fx";
import { formatDate } from "@/lib/dates";

export async function saveRateAction(_: ActionState, f: FormData): Promise<ActionState> {
  try {
    const { corrected } = await saveRate(await actor("budget:write"), { currency: str(f, "currency"), rate: str(f, "rate"), date: str(f, "date") });
    refresh();
    return ok(corrected ? "Rate corrected." : "Rate added.");
  } catch (e) { return fail(e); }
}

export async function deleteRateAction(id: string, _: ActionState, _f: FormData): Promise<ActionState> {
  try { await deleteRate(await actor("budget:write"), id); } catch (e) { return fail(e); }
  refresh();
  return ok("Rate deleted.");
}

export async function createBudgetAction(_: ActionState, f: FormData): Promise<ActionState> {
  let id: string;
  try {
    const [scope = "", ref] = str(f, "scope").split(":");
    id = (await createBudget(await actor("budget:write"), {
      name: str(f, "name"), scope, scopeRefId: ref ?? null, periodType: str(f, "periodType"),
      periodStart: str(f, "startMonth") && `${str(f, "startYear")}-${str(f, "startMonth")}-01`, amount: str(f, "amount"), ownerId: opt(f, "ownerId"),
    })).id;
  } catch (e) { return fail(e); }
  redirect(`/budgets/${id}`);
}

export async function updateBudgetAction(id: string, _: ActionState, f: FormData): Promise<ActionState> {
  try { await updateBudget(await actor("budget:write"), id, { name: str(f, "name"), ownerId: opt(f, "ownerId") }); } catch (e) { return fail(e); }
  refresh();
  return ok("Saved.");
}

export async function changeBudgetLimitAction(id: string, _: ActionState, f: FormData): Promise<ActionState> {
  try {
    const { effectiveFrom } = await changeBudgetLimit(await actor("budget:write"), id, { amount: str(f, "amount"), from: str(f, "from") });
    refresh();
    return ok(`New limit applies from ${formatDate(effectiveFrom)}.`);
  } catch (e) { return fail(e); }
}

export async function setBudgetArchivedAction(id: string, archived: boolean, _: ActionState, _f: FormData): Promise<ActionState> {
  try { await setBudgetArchived(await actor("budget:write"), id, archived); } catch (e) { return fail(e); }
  refresh();
  return ok(archived ? "Budget stopped." : "Budget started again.");
}
