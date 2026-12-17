import { notFound } from "next/navigation";
import { requirePageSession } from "@/lib/auth/guard";
import { Panel, PageHeader, EmptyState, ButtonLink } from "@/components/ui/primitives";

// Temporary during development: routes whose module hasn't shipped yet.
// Each entry is deleted when its real route is added (real routes take precedence).
const PENDING: Record<string, { title: string; milestone: string }> = {
  subscriptions: { title: "Subscriptions", milestone: "M2 — Financial database" },
  invoices: { title: "Invoices", milestone: "M2/M3 — Financial database and invoice intelligence" },
  payments: { title: "Payments", milestone: "M2 — Financial database" },
  vendors: { title: "Vendors", milestone: "M2 — Financial database" },
  renewals: { title: "Renewals", milestone: "M4 — Renewal engine" },
  approvals: { title: "Approvals", milestone: "M4 — Renewal engine and approvals" },
  budgets: { title: "Budgets", milestone: "M5 — Analytics" },
  reports: { title: "Reports", milestone: "M5 — Analytics" },
  "ai-usage": { title: "AI usage", milestone: "M3 — Invoice intelligence" },
  team: { title: "Team", milestone: "M2 — team management" },
  settings: { title: "Settings", milestone: "M2 — organization settings" },
  notifications: { title: "Notifications", milestone: "M4 — Renewal engine" },
};

export default async function PendingModule({ params }: { params: Promise<{ slug: string[] }> }) {
  await requirePageSession();
  const { slug } = await params;
  const mod = PENDING[slug[0] ?? ""];
  if (!mod) notFound();
  return (
    <>
      <PageHeader title={mod.title} />
      <Panel>
        <EmptyState title="This module isn't built yet" body={`It's scheduled for ${mod.milestone}. Nothing on this page is simulated.`}
          action={<ButtonLink href="/" variant="secondary">Back to dashboard</ButtonLink>} />
      </Panel>
    </>
  );
}
