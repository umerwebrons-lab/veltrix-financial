import { eq } from "drizzle-orm";
import type { DbOrTx } from "@/db";
import { organizations } from "@/db/schema";
import { formatDate, monthStart, todayInTz } from "@/lib/dates";
import { formatMoney, toDecimal } from "@/lib/money";
import { addMonthsIso } from "@/lib/periods";
import { notify, renewalRecipients } from "@/server/notify";
import { getMonthComparison, type MonthComparison } from "@/server/queries/month";

/** How far into the new month the summary may still go out, for when the worker was down on the 1st. */
const LAST_DAY = 5;

export function monthSummaryText(c: MonthComparison, currency: string): { title: string; body: string } {
  const money = (v: string) => formatMoney(toDecimal(v).abs(), currency), name = (m: string) => formatDate(m, { month: "long" });
  const delta = toDecimal(c.now).minus(toDecimal(c.before));
  const versus = delta.isZero() ? `the same as ${name(c.previous)}` : `${money(delta.toString())} ${delta.gt(0) ? "more" : "less"} than ${name(c.previous)}`;
  const top = (cs: typeof c.changes.up) => cs.slice(0, 3).map((x) => `${x.label} ${money(x.delta)} (${x.reason.toLowerCase()})`).join(", ");
  return {
    title: `${name(c.month)} spending: ${money(c.now)}, ${versus}`,
    body: [c.changes.up.length && `Costs that went up: ${top(c.changes.up)}.`, c.changes.down.length && `Costs that went down: ${top(c.changes.down)}.`,
      !c.changes.up.length && !c.changes.down.length && "No service changed its cost.", c.gaps.length > 0 && "Some amounts have no exchange rate and aren't included."].filter(Boolean).join(" "),
  };
}

/** Once a month, at the start: how the month that just ended compares with the one before. */
export async function sendMonthSummary(tx: DbOrTx, organizationId: string, now = new Date()): Promise<number> {
  const [org] = await tx.select({ tz: organizations.timezone, baseCurrency: organizations.baseCurrency }).from(organizations).where(eq(organizations.id, organizationId));
  if (!org) return 0;
  const today = todayInTz(org.tz, now);
  if (Number(today.slice(8)) > LAST_DAY) return 0;
  const month = addMonthsIso(monthStart(today), -1);
  const c = await getMonthComparison({ organizationId, baseCurrency: org.baseCurrency }, month, today, tx);
  if (toDecimal(c.now).isZero() && toDecimal(c.before).isZero()) return 0;
  return notify(tx, {
    organizationId, userIds: await renewalRecipients(tx, organizationId, null), type: "system", ...monthSummaryText(c, org.baseCurrency),
    href: `/reports/month?month=${month.slice(0, 7)}`, email: true, dedupeKey: `month:${organizationId}:${month}`,
  });
}
