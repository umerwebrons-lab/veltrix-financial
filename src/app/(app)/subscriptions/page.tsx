import type { Metadata } from "next";
import Link from "next/link";
import { requirePageSession, can } from "@/lib/auth/guard";
import { listSubscriptions, countSubscriptions, SUBSCRIPTION_FILTERS, type SubscriptionFilter } from "@/server/queries/subscriptions";
import { formatDate } from "@/lib/dates";
import { cycleLabel } from "@/lib/format";
import { Panel, PageHeader, EmptyState, ButtonLink } from "@/components/ui/primitives";
import { Table, Th, Td, Tr } from "@/components/ui/table";
import { StatusBadge } from "@/components/ui/status";
import { Money } from "@/components/ui/money";
import { FilterTabs, SearchBox } from "@/components/ui/filters";

export const metadata: Metadata = { title: "Subscriptions" };

export default async function SubscriptionsPage({ searchParams }: { searchParams: Promise<{ q?: string; filter?: string }> }) {
  const s = await requirePageSession("subscription:read");
  const sp = await searchParams;
  const filter: SubscriptionFilter = sp.filter && sp.filter in SUBSCRIPTION_FILTERS ? (sp.filter as SubscriptionFilter) : "current";
  const [rows, counts] = await Promise.all([listSubscriptions(s.organizationId, { filter, q: sp.q }), countSubscriptions(s.organizationId)]);
  const count = (f: SubscriptionFilter) => counts.filter((c) => (SUBSCRIPTION_FILTERS[f] as readonly string[]).includes(c.status)).reduce((a, c) => a + c.n, 0);
  const canWrite = can(s, "subscription:write");

  return (
    <>
      <PageHeader title="Subscriptions" description="Recurring services, their current price and billing terms."
        actions={canWrite && <ButtonLink href="/subscriptions/new">Add subscription</ButtonLink>} />
      <Panel>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line-soft px-5 py-3">
          <FilterTabs base="/subscriptions" current={filter} keep={{ q: sp.q }} items={[
            { key: "current", label: "Current", count: count("current") },
            { key: "ended", label: "Ended", count: count("ended") },
            { key: "archived", label: "Archived", count: count("archived") },
          ]} />
          <SearchBox action="/subscriptions" defaultValue={sp.q} placeholder="Search by name, vendor or plan" hidden={{ filter }} />
        </div>
        {rows.length === 0 ? (
          <EmptyState title={sp.q ? "No subscriptions match" : "No subscriptions here"}
            body={sp.q ? "Try a different search." : "Add the software and services you pay for regularly to see what's coming up."}
            action={canWrite && filter === "current" && !sp.q ? <ButtonLink href="/subscriptions/new">Add subscription</ButtonLink> : undefined} />
        ) : (
          <Table>
            <thead><tr><Th>Subscription</Th><Th>Vendor</Th><Th>Status</Th><Th>Billing</Th><Th>Owner</Th><Th align="right">Current price</Th></tr></thead>
            <tbody>{rows.map((r) => (
              <Tr key={r.id}>
                <Td>
                  <Link href={`/subscriptions/${r.id}`} className="font-medium hover:text-primary">{r.name}</Link>
                  {(r.planName || r.seats != null) && <p className="text-[12.5px] text-muted">{[r.planName, r.seats != null ? `${r.seats} seats` : null].filter(Boolean).join(", ")}</p>}
                </Td>
                <Td><Link href={`/vendors/${r.vendorId}`} className="text-ink-2 hover:text-primary">{r.vendor}</Link></Td>
                <Td>
                  <StatusBadge status={r.status} />
                  {r.status === "trial" && r.trialEndDate && <p className="mt-0.5 text-[12px] text-muted">ends {formatDate(r.trialEndDate)}</p>}
                  {r.status === "cancelled" && r.cancellationEffectiveDate && <p className="mt-0.5 text-[12px] text-muted">from {formatDate(r.cancellationEffectiveDate)}</p>}
                </Td>
                <Td className="text-ink-2">{cycleLabel(r.billingCycle, r.intervalUnit, r.intervalCount)}{r.renewalMode === "manual_approval" && <p className="text-[12px] text-muted">needs approval</p>}</Td>
                <Td className="text-ink-2">{r.owner ?? <span className="text-faint">—</span>}</Td>
                <Td align="right">{r.amount && r.currency ? <Money amount={r.amount} currency={r.currency} /> : "—"}</Td>
              </Tr>
            ))}</tbody>
          </Table>
        )}
      </Panel>
    </>
  );
}
