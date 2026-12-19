import { and, eq, inArray, lte } from "drizzle-orm";
import { db } from "@/db";
import { jobRuns, organizations, subscriptions, subscriptionTerms } from "@/db/schema";
import { writeAudit } from "@/lib/audit";
import { todayInTz } from "@/lib/dates";
import { log } from "@/lib/logger";
import { sendBudgetAlerts } from "@/server/budget-alerts";
import { sendMonthSummary } from "@/server/month-summary";
import { activeMembers, notify, renewalRecipients } from "@/server/notify";
import { sendRenewalReminders } from "@/server/renewals/reminders";
import { syncRenewals } from "@/server/renewals/sync";
import { sendAssetReminders } from "@/server/renewals/web-assets";
import { MAX_ATTEMPTS, runJob, type RunOutcome } from "./runner";

export const RENEWALS_JOB = "renewals.daily";
/** Reminders go out in the morning, organization time. */
const MORNING_HOUR = 7;

export const renewalRunKey = (organizationId: string, date: string) => `${organizationId}:${date}`;

const hourInTz = (timeZone: string, at: Date) => Number(new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", hourCycle: "h23" }).format(at));

/** Organizations whose daily run hasn't happened yet today (their own calendar day). */
export async function dueRenewalRuns(now = new Date(), opts: { anyHour?: boolean } = {}): Promise<{ organizationId: string; date: string }[]> {
  const orgs = await db.select({ id: organizations.id, timezone: organizations.timezone }).from(organizations);
  const due = orgs.filter((o) => opts.anyHour || hourInTz(o.timezone, now) >= MORNING_HOUR)
    .map((o) => ({ organizationId: o.id, date: todayInTz(o.timezone, now) }));
  if (!due.length) return [];
  const runs = await db.select().from(jobRuns)
    .where(and(eq(jobRuns.jobName, RENEWALS_JOB), inArray(jobRuns.runKey, due.map((d) => renewalRunKey(d.organizationId, d.date)))));
  const finished = new Set(runs.filter((r) => r.status === "succeeded" || (r.status === "failed" && r.attempts >= MAX_ATTEMPTS)).map((r) => r.runKey));
  return due.filter((d) => !finished.has(renewalRunKey(d.organizationId, d.date)));
}

/** Paused subscriptions with a resume date start again on that day. */
async function resumeDue(organizationId: string, now: Date): Promise<number> {
  return db.transaction(async (tx) => {
    const rows = await tx.select({ sub: subscriptions, tz: subscriptionTerms.billingTimezone, to: subscriptionTerms.effectiveTo }).from(subscriptions)
      .innerJoin(subscriptionTerms, eq(subscriptionTerms.subscriptionId, subscriptions.id))
      .where(and(eq(subscriptions.organizationId, organizationId), eq(subscriptions.status, "paused"), lte(subscriptions.resumeDate, new Date(now.getTime() + 86_400_000).toISOString().slice(0, 10))));
    let n = 0;
    for (const { sub, tz, to } of rows) {
      if (to || sub.resumeDate! > todayInTz(tz, now)) continue;
      await tx.update(subscriptions).set({ status: "active", pausedAt: null, resumeDate: null, updatedAt: new Date() }).where(eq(subscriptions.id, sub.id));
      await writeAudit(tx, { userId: null, email: "system", organizationId }, {
        action: "subscription.resume", resourceType: "subscription", resourceId: sub.id, before: { status: "paused", resumeDate: sub.resumeDate }, after: { status: "active" },
      });
      await notify(tx, {
        organizationId, userIds: await renewalRecipients(tx, organizationId, sub.ownerId), type: "subscription",
        title: `${sub.name} has resumed`, body: "It was paused until today. Its renewals are scheduled again.", href: `/subscriptions/${sub.id}`, dedupeKey: `resumed:${sub.id}:${sub.resumeDate}`,
      });
      n++;
    }
    return n;
  });
}

/** One organization's daily run: resume paused subscriptions, extend the schedule, open approvals, send reminders and budget alerts. */
export async function runRenewals(organizationId: string, date: string, now = new Date()): Promise<RunOutcome> {
  return runJob(RENEWALS_JOB, renewalRunKey(organizationId, date), async () => {
    const resumed = await resumeDue(organizationId, now);
    const subs = await db.select({ id: subscriptions.id }).from(subscriptions)
      .where(and(eq(subscriptions.organizationId, organizationId), inArray(subscriptions.status, ["trial", "active", "paused", "cancelled"])));
    const total = { added: 0, updated: 0, removed: 0 };
    let failed = 0;
    for (const { id } of subs) {
      try {
        // One transaction each: a problem with one subscription can't hold back everyone else's reminders.
        const r = await db.transaction(async (tx) => {
          await tx.select({ id: subscriptions.id }).from(subscriptions).where(eq(subscriptions.id, id)).for("update");
          return syncRenewals(tx, organizationId, id, now);
        });
        total.added += r.added; total.updated += r.updated; total.removed += r.removed;
      } catch (e) {
        failed++;
        log.error("renewals.sync_failed", { org_id: organizationId, subscription_id: id, error: e instanceof Error ? e.message : String(e) });
      }
    }
    const reminders = await db.transaction((tx) => sendRenewalReminders(tx, organizationId, now))
      + await db.transaction((tx) => sendAssetReminders(tx, organizationId, now))
      + await db.transaction((tx) => sendBudgetAlerts(tx, organizationId, now))
      + await db.transaction((tx) => sendMonthSummary(tx, organizationId, now));
    if (failed) throw new Error(`${failed} of ${subs.length} subscriptions couldn't be scheduled`);
    return { resumed, ...total, reminders };
  }, async (error) => {
    await notify(db, {
      organizationId, userIds: await activeMembers(db, organizationId, (r) => r === "owner"), type: "system", email: true,
      title: "Renewal reminders may be incomplete today", body: `The daily renewal check failed ${MAX_ATTEMPTS} times: ${error}. It runs again tomorrow.`,
      href: "/renewals", dedupeKey: `job-failed:${RENEWALS_JOB}:${date}`,
    });
  });
}
