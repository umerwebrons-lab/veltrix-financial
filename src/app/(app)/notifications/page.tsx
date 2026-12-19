import type { Metadata } from "next";
import { requirePageSession, can } from "@/lib/auth/guard";
import { listNotifications } from "@/server/queries/notifications";
import { markAllReadAction, openNotificationAction } from "@/server/actions/renewals";
import { formatDate, todayInTz } from "@/lib/dates";
import { cn } from "@/lib/utils";
import { Panel, PageHeader, EmptyState, Button } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Notifications" };

export default async function NotificationsPage() {
  const s = await requirePageSession();
  const rows = await listNotifications(s.organizationId, s.userId);
  const today = todayInTz(s.timezone);
  const unread = rows.some((r) => !r.readAt);
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: s.timezone, hour: "2-digit", minute: "2-digit" });
  const when = (d: Date) => { const day = todayInTz(s.timezone, d); return day === today ? time.format(d) : formatDate(day, { day: "numeric", month: "short" }); };

  return (
    <>
      <PageHeader title="Notifications" description="Renewal reminders, approval requests and their results."
        actions={unread && <form action={markAllReadAction}><Button type="submit" variant="secondary">Mark all as read</Button></form>} />
      <Panel>
        {rows.length === 0 ? <EmptyState title="You're up to date" body="Reminders before renewals and requests for your approval will appear here." /> : (
          <ul className="divide-y divide-line-soft">
            {rows.map((n) => (
              <li key={n.id}>
                <form action={openNotificationAction}>
                  <input type="hidden" name="id" value={n.id} />
                  <button type="submit" className="grid w-full grid-cols-[10px_1fr_auto] items-start gap-x-3 px-5 py-3.5 text-left hover:bg-canvas">
                    <span className={cn("mt-1.5 size-2 rounded-full", n.readAt ? "bg-transparent" : "bg-primary")}>{!n.readAt && <span className="sr-only">Unread</span>}</span>
                    <span className="min-w-0">
                      <span className={cn("block text-[14px]", n.readAt ? "text-ink-2" : "font-semibold")}>{n.title}</span>
                      {n.body && <span className="mt-0.5 block text-[13px] text-muted">{n.body}</span>}
                    </span>
                    <time dateTime={n.createdAt.toISOString()} className="num pt-0.5 text-[12.5px] text-muted">{when(n.createdAt)}</time>
                  </button>
                </form>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      {can(s, "settings:read") && !process.env["SMTP_URL"] && (
        <p className="mt-3 text-[12.5px] text-muted">E-mail is off because no mail server is set up, so notifications only appear here. Set SMTP_URL on the server to turn it on.</p>
      )}
    </>
  );
}
