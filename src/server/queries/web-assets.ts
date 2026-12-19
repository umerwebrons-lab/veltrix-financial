import "server-only";
import { and, asc, eq, ilike, or } from "drizzle-orm";
import { db } from "@/db";
import { webAssets } from "@/db/schema";
import { addDaysIso } from "@/lib/dates";
import { sumMoney } from "@/lib/money";
import { assetState, EXPIRING_DAYS, expectedCharges } from "@/lib/web-assets";

export const ASSET_VIEWS = ["all", "domain", "hosting", "soon", "expired"] as const;
export type AssetView = (typeof ASSET_VIEWS)[number];
export type WebAsset = typeof webAssets.$inferSelect;

const inView = (a: WebAsset, view: AssetView, today: string): boolean => {
  const state = assetState(a, today);
  switch (view) {
    case "all": return true;
    case "soon": return (state === "active" || state === "not_renewing") && a.expiresOn <= addDaysIso(today, EXPIRING_DAYS);
    case "expired": return state === "expired" || state === "check";
    default: return a.kind === view;
  }
};

/** Soonest expiry first, with cancelled entries last. */
export async function listWebAssets(org: string, today: string, opts: { view?: AssetView; q?: string } = {}) {
  const q = opts.q?.trim().slice(0, 100).replace(/[%_\\]/g, "\\$&");
  const rows = await db.select().from(webAssets).where(and(
    eq(webAssets.organizationId, org),
    q ? or(ilike(webAssets.name, `%${q}%`), ilike(webAssets.provider, `%${q}%`), ilike(webAssets.accountUsername, `%${q}%`)) : undefined,
  )).orderBy(asc(webAssets.expiresOn), asc(webAssets.name)).limit(5000);
  const sorted = [...rows.filter((r) => r.status !== "cancelled"), ...rows.filter((r) => r.status === "cancelled")];
  const counts = Object.fromEntries(ASSET_VIEWS.map((v) => [v, rows.filter((r) => inView(r, v, today)).length])) as Record<AssetView, number>;
  const shown = sorted.filter((r) => inView(r, opts.view ?? "all", today));
  // Expected cost of the listed entries over the next year, per currency (never added across currencies).
  const year = [...Map.groupBy(shown, (r) => r.currencyCode)].map(([currency, rs]) => ({
    currency, amount: sumMoney(rs.flatMap((r) => expectedCharges(r, today, addDaysIso(today, 365), today).map(() => r.renewalCost))).toString(),
  })).filter((x) => Number(x.amount) > 0);
  return { rows: shown, counts, year };
}

export async function getWebAsset(org: string, id: string): Promise<WebAsset | null> {
  const [row] = await db.select().from(webAssets).where(and(eq(webAssets.id, id), eq(webAssets.organizationId, org)));
  return row ?? null;
}

/** Providers already used, to keep spelling consistent when adding entries. */
export async function listProviders(org: string): Promise<string[]> {
  const rows = await db.selectDistinct({ p: webAssets.provider }).from(webAssets).where(eq(webAssets.organizationId, org)).orderBy(asc(webAssets.provider));
  return rows.map((r) => r.p);
}
