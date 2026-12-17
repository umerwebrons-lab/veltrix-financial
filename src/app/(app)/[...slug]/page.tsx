import { notFound } from "next/navigation";
import { requirePageSession } from "@/lib/auth/guard";
import { Panel, PageHeader, EmptyState, ButtonLink } from "@/components/ui/primitives";

// Temporary during development: routes whose module hasn't shipped yet.
// Each entry is deleted when its real route is added (real routes take precedence).
const PENDING: Record<string, { title: string; milestone: string }> = {
  renewals: { title: "Renewals", milestone: "M4 — Renewal engine" },
  approvals: { title: "Approvals", milestone: "M4 — Renewal engine and approvals" },
  budgets: { title: "Budgets", milestone: "M5 — Analytics" },
  reports: { title: "Reports", milestone: "M5 — Analytics" },
  "ai-usage": { title: "AI usage", milestone: "M3 — Invoice intelligence" },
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
