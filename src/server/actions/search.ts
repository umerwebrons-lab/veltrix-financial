"use server";
import { actor } from "./runtime";
import { searchEverything, type SearchHit } from "@/server/queries/search";

/** For the quick search box. Only the caller's organization, only what their access level may open. */
export async function searchAction(q: string): Promise<SearchHit[]> {
  const a = await actor("dashboard:read");
  return searchEverything(a.organizationId, a.role, String(q ?? ""));
}
