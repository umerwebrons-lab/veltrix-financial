import { addMonthsIso } from "./periods";
import { daysBetween } from "./dates";

export const ASSET_KINDS = ["domain", "hosting"] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];
export const ASSET_KIND_LABELS: Record<AssetKind, string> = { domain: "Domain", hosting: "Hosting" };
export const ASSET_STATUSES = ["active", "not_renewing", "cancelled"] as const;
export type AssetStatus = (typeof ASSET_STATUSES)[number];
export const ASSET_STATUS_LABELS: Record<AssetStatus, string> = { active: "Active", not_renewing: "Not renewing", cancelled: "Cancelled" };

/** "Expiring soon" in lists and on the dashboard. */
export const EXPIRING_DAYS = 60;

type Asset = { status: AssetStatus; autoRenew: boolean; expiresOn: string; termMonths: number };
export type AssetState = "active" | "not_renewing" | "cancelled" | "expired" | "check";

/** `check`: the provider should have renewed it on that date, but nobody has confirmed it yet. */
export function assetState(a: Asset, today: string): AssetState {
  if (a.status === "cancelled") return "cancelled";
  if (a.expiresOn < today) return a.status === "active" && a.autoRenew ? "check" : "expired";
  return a.status;
}

export const tenureLabel = (months: number) => {
  const [n, unit] = months % 12 === 0 ? [months / 12, "year"] : [months, "month"];
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
};

/** When it's expected to be charged between two dates. Nothing for plans that won't be renewed or have lapsed. */
export function expectedCharges(a: Asset, from: string, to: string, today: string): string[] {
  const state = assetState(a, today);
  if (state !== "active" && state !== "check") return [];
  const out: string[] = [];
  for (let i = 0, d = a.expiresOn; d <= to; i++, d = addMonthsIso(a.expiresOn, i * a.termMonths)) if (d >= from) out.push(d);
  return out;
}

export const expiryText = (expiresOn: string, today: string): string => {
  const days = daysBetween(today, expiresOn);
  if (days === 0) return "today";
  if (days < 0) return `${-days} ${days === -1 ? "day" : "days"} ago`;
  return days === 1 ? "tomorrow" : `in ${days} days`;
};
