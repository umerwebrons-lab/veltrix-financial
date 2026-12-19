import { and, asc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { memberships, notifications, organizations, users } from "@/db/schema";
import { log } from "@/lib/logger";
import { getMailer, notificationMail } from "@/lib/mailer";

const MAX_EMAIL_ATTEMPTS = 5;

/** Sends queued notification e-mails. Without SMTP they're marked skipped, so turning it on later doesn't send a backlog. */
export async function deliverQueuedEmails(limit = 50): Promise<{ sent: number; failed: number; skipped: number }> {
  const out = { sent: 0, failed: 0, skipped: 0 };
  const mailer = getMailer();
  if (!mailer) {
    const rows = await db.update(notifications).set({ emailStatus: "skipped" }).where(eq(notifications.emailStatus, "queued")).returning({ id: notifications.id });
    out.skipped = rows.length;
    if (rows.length) log.info("email.not_configured", { skipped: rows.length });
    return out;
  }
  for (let i = 0; i < limit; i++) {
    const more = await db.transaction(async (tx) => {
      const [n] = await tx.select().from(notifications).where(eq(notifications.emailStatus, "queued"))
        .orderBy(asc(notifications.emailAttempts), asc(notifications.createdAt)).limit(1).for("update", { skipLocked: true });
      if (!n) return false;
      const set = (patch: Partial<typeof notifications.$inferInsert>) => tx.update(notifications).set(patch).where(eq(notifications.id, n.id));
      const [to] = await tx.select({ email: users.email, org: organizations.name }).from(users)
        .innerJoin(memberships, and(eq(memberships.userId, users.id), eq(memberships.organizationId, n.organizationId), eq(memberships.status, "active")))
        .innerJoin(organizations, eq(organizations.id, memberships.organizationId)).where(eq(users.id, n.userId));
      if (!to) { await set({ emailStatus: "skipped" }); out.skipped++; return true; } // no longer a member
      try {
        await mailer.send(notificationMail({ to: to.email, title: n.title, body: n.body, href: n.href, organization: to.org }));
        await set({ emailStatus: "sent", emailSentAt: new Date(), emailAttempts: sql`${notifications.emailAttempts} + 1` as never });
        out.sent++;
        return true;
      } catch (e) {
        const attempts = n.emailAttempts + 1;
        await set({ emailAttempts: attempts, emailStatus: attempts >= MAX_EMAIL_ATTEMPTS ? "failed" : "queued" });
        out.failed++;
        log.warn("email.send_failed", { notification_id: n.id, attempt: attempts, error: e instanceof Error ? e.message : String(e) });
        return false; // the server is probably unavailable; try the rest on the next run
      }
    });
    if (!more) break;
  }
  return out;
}
