import { and, eq, isNull, sql } from "drizzle-orm";
import { requirePageSession } from "@/lib/auth/guard";
import { hasPermission, ROLE_LABELS } from "@/lib/rbac";
import { db } from "@/db";
import { notifications } from "@/db/schema";
import { NAV } from "@/components/shell/nav";
import { AppFrame } from "@/components/shell/AppFrame";
import { logoutAction } from "../(auth)/actions";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const s = await requirePageSession();
  const groups = NAV.map((g) => ({ ...g, items: g.items.filter((i) => hasPermission(s.role, i.permission)) })).filter((g) => g.items.length);
  const [{ n } = { n: 0 }] = await db.select({ n: sql<number>`COUNT(*)`.mapWith(Number) }).from(notifications)
    .where(and(eq(notifications.userId, s.userId), eq(notifications.organizationId, s.organizationId), isNull(notifications.readAt)));
  return (
    <AppFrame groups={groups} orgName={s.organizationName} unread={n}
      user={{ name: s.name, email: s.email, roleLabel: ROLE_LABELS[s.role] }} logout={logoutAction}>
      {children}
    </AppFrame>
  );
}
