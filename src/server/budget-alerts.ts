import { eq } from "drizzle-orm";
import type { DbOrTx } from "@/db";
import { organizations } from "@/db/schema";
import { todayInTz } from "@/lib/dates";
import { formatMoney, toDecimal } from "@/lib/money";
import { periodLabel } from "@/lib/periods";
import { notify, renewalRecipients } from "@/server/notify";
import { listBudgets, type BudgetStatus } from "@/server/queries/budgets";

export function budgetAlertText(b: BudgetStatus): { title: string; body: string } {
  const money = (v: string) => formatMoney(v, b.budget.currencyCode), period = periodLabel(b.period);
  const over = (total: string) => money(toDecimal(total).minus(toDecimal(b.limit)).toString());
  if (b.health === "over") return { title: `${b.budget.name} is over its limit`, body: `${money(b.spent)} is paid in ${period}, ${over(b.spent)} more than the limit of ${money(b.limit)}.` };
  return {
    title: `${b.budget.name} is likely to go over its limit`,
    body: `In ${period}, ${money(b.spent)} is paid, ${money(b.owed)} is owed and ${money(b.expected)} is expected. That's ${over(b.projected)} more than the limit of ${money(b.limit)}.`,
  };
}

/** Once per budget, period, limit and state: "likely to go over" first, "over" if it happens. */
export async function sendBudgetAlerts(tx: DbOrTx, organizationId: string, now = new Date()): Promise<number> {
  const [org] = await tx.select({ tz: organizations.timezone, baseCurrency: organizations.baseCurrency }).from(organizations).where(eq(organizations.id, organizationId));
  if (!org) return 0;
  const list = await listBudgets({ organizationId, baseCurrency: org.baseCurrency }, todayInTz(org.tz, now), { conn: tx });
  let sent = 0;
  for (const b of list) {
    if (!b.running || b.health === "on_track") continue;
    sent += await notify(tx, {
      organizationId, userIds: await renewalRecipients(tx, organizationId, b.budget.ownerId), type: "budget", ...budgetAlertText(b), href: `/budgets/${b.budget.id}`, email: true,
      dedupeKey: `budget:${b.budget.id}:${b.period.start}:${b.health}:${toDecimal(b.limit).toString()}`,
    });
  }
  return sent;
}
