import { requirePageSession } from "@/lib/auth/guard";
import { hasPermission, ROLE_LABELS } from "@/lib/rbac";
import { countPendingApprovals } from "@/server/queries/renewals";
import { countUnread } from "@/server/queries/notifications";
import { NAV } from "@/components/shell/nav";
import { AppFrame } from "@/components/shell/AppFrame";
import { logoutAction } from "../(auth)/actions";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const s = await requirePageSession();
  const [n, approvals] = await Promise.all([
    countUnread(s.organizationId, s.userId), hasPermission(s.role, "approval:act") ? countPendingApprovals(s.organizationId) : 0,
  ]);
  const groups = NAV.map((g) => ({
    ...g, items: g.items.filter((i) => hasPermission(s.role, i.permission)).map((i) => (i.href === "/approvals" ? { ...i, count: approvals } : i)),
  })).filter((g) => g.items.length);
  return (
    <AppFrame groups={groups} orgName={s.organizationName} unread={n}
      user={{ name: s.name, email: s.email, roleLabel: ROLE_LABELS[s.role] }} logout={logoutAction}>
      {children}
    </AppFrame>
  );
}
