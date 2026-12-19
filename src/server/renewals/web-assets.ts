import { and, eq, lte, ne } from "drizzle-orm";
import type { DbOrTx } from "@/db";
import { organizations, webAssets } from "@/db/schema";
import { addDaysIso, daysBetween, formatDate, todayInTz } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { assetState, expiryText } from "@/lib/web-assets";
import { activeMembers, notify } from "@/server/notify";
import { dueLead } from "./recurrence";

type Asset = typeof webAssets.$inferSelect;

/** Someone has to act when it doesn't renew by itself, so those start earlier and repeat more often. */
export const assetLeads = (a: Pick<Asset, "autoRenew" | "status">): number[] =>
  a.status === "not_renewing" ? (a.autoRenew ? [30, 7, 1] : []) : a.autoRenew ? [30, 7] : [60, 30, 14, 7, 3, 1];
/** How long after the date a missed "is it renewed?" question is still worth asking. */
const AFTER_DAYS = 30;

/** Which reminder applies today, as "<expiry date>:<lead>", or null. */
export function dueAssetReminder(a: Asset, today: string): string | null {
  if (a.status === "cancelled") return null;
  const left = daysBetween(today, a.expiresOn);
  if (left < 0) return a.status === "active" && left >= -AFTER_DAYS ? `${a.expiresOn}:after` : null;
  const lead = dueLead(assetLeads(a), left);
  return lead == null ? null : `${a.expiresOn}:${lead}d`;
}

export function assetReminderText(a: Asset, today: string): { title: string; body: string } {
  const when = expiryText(a.expiresOn, today), date = formatDate(a.expiresOn), cost = formatMoney(a.renewalCost, a.currencyCode);
  const where = `${a.provider}${a.accountUsername ? ` (${a.accountUsername})` : ""}`;
  if (a.status === "not_renewing") return { title: `${a.name} will still be charged ${when}`, body: `You marked it as not renewing, but auto-renew is on. Turn it off at ${where} before ${date} to avoid ${cost}.` };
  if (assetState(a, today) === "check") return { title: `Did ${a.name} renew?`, body: `${where} should have renewed it on ${date} for ${cost}. Check it there, then mark it as renewed.` };
  if (a.expiresOn < today) return { title: `${a.name} expired ${when}`, body: `It ran out on ${date} at ${where}. Renew it there (${cost}), or mark it as cancelled.` };
  return a.autoRenew
    ? { title: `${a.name} renews ${when}`, body: `${where} will charge about ${cost} on ${date}. Turn off auto-renew there if it isn't needed.` }
    : { title: `${a.name} expires ${when}`, body: `Auto-renew is off. Renew it at ${where} before ${date}. Expected cost: ${cost}.` };
}

/** One message a day per person, however many entries are due. */
export async function sendAssetReminders(tx: DbOrTx, organizationId: string, now = new Date()): Promise<number> {
  const [org] = await tx.select({ tz: organizations.timezone }).from(organizations).where(eq(organizations.id, organizationId));
  if (!org) return 0;
  const today = todayInTz(org.tz, now);
  const rows = await tx.select().from(webAssets).where(and(
    eq(webAssets.organizationId, organizationId), ne(webAssets.status, "cancelled"), lte(webAssets.expiresOn, addDaysIso(today, 60)),
  )).orderBy(webAssets.expiresOn, webAssets.name).for("update");
  const due = rows.flatMap((a) => {
    const key = dueAssetReminder(a, today);
    return key && key !== a.lastReminder ? [{ a, key }] : [];
  });
  if (!due.length) return 0;
  for (const { a, key } of due) await tx.update(webAssets).set({ lastReminder: key }).where(eq(webAssets.id, a.id));
  const texts = due.map(({ a }) => assetReminderText(a, today));
  const one = due.length === 1 ? { ...texts[0]!, href: `/domains/${due[0]!.a.id}` } : {
    title: `${due.length} domains and hosting plans need attention`, body: texts.map((t) => `${t.title}.`).join("\n"), href: "/domains?view=soon",
  };
  return notify(tx, {
    organizationId, userIds: await activeMembers(tx, organizationId, (r) => r === "owner" || r === "finance_admin"), type: "renewal", ...one,
    dedupeKey: `web-assets:${today}:${due.map((d) => `${d.a.id}:${d.key}`).sort().join("|").slice(0, 400)}`, email: true,
  });
}
