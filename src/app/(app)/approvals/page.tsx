import type { Metadata } from "next";
import Link from "next/link";
import { requirePageSession, can } from "@/lib/auth/guard";
import { countPendingApprovals, listApprovals } from "@/server/queries/renewals";
import { decideApprovalAction } from "@/server/actions/renewals";
import { DECIDE_PERMISSION, type ApprovalType } from "@/server/approvals";
import { canSelfVerify } from "@/server/domain/payments";
import { db } from "@/db";
import { daysBetween, formatDate, todayInTz } from "@/lib/dates";
import { Panel, PageHeader, EmptyState } from "@/components/ui/primitives";
import { Badge } from "@/components/ui/status";
import { Money } from "@/components/ui/money";
import { FilterTabs } from "@/components/ui/filters";
import { ConfirmAction } from "@/components/forms/ActionForm";

export const metadata: Metadata = { title: "Approvals" };

type Row = Awaited<ReturnType<typeof listApprovals>>[number];
type Copy = { kind: string; href: (id: string) => string; approve: [label: string, title: string, body: string]; reject: [label: string, title: string, body: string, reason: string, required: boolean] };
const COPY: Record<ApprovalType, Copy> = {
  invoice_approval: {
    kind: "Invoice", href: (id) => `/invoices/${id}`,
    approve: ["Approve", "Approve this invoice?", "It becomes payable and counts toward outstanding balances."],
    reject: ["Send back", "Send this invoice back?", "It stays a draft so it can be corrected.", "What needs to change?", true],
  },
  payment_verification: {
    kind: "Payment", href: (id) => `/payments/${id}`,
    approve: ["Verify", "Verify this payment?", "Check it against the bank or card statement first. Verifying reduces invoice balances."],
    reject: ["Mark as failed", "Did this payment fail?", "It's released from any invoices it was applied to.", "What happened?", true],
  },
  renewal: {
    kind: "Renewal", href: (id) => `/renewals/${id}`,
    approve: ["Renew", "Confirm this renewal?", "It stays a forecast until the vendor's invoice is approved."],
    reject: ["Don't renew", "Don't renew?", "The subscription ends before this billing date. You still have to cancel with the vendor: Veltrix doesn't do this for you.", "Reason (optional)", false],
  },
};

function Due({ at, today }: { at: Date; today: string }) {
  const date = at.toISOString().slice(0, 10), left = daysBetween(today, date);
  return <span className={left <= 3 ? "font-medium text-warning-ink" : undefined}>{left < 0 ? `The last day to cancel was ${formatDate(date)}` : `Last day to cancel: ${formatDate(date)}`}</span>;
}

export default async function ApprovalsPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const s = await requirePageSession("approval:act");
  const view = (await searchParams).view === "decided" ? "decided" : "waiting";
  const today = todayInTz(s.timezone);
  const [rows, waiting, selfVerify] = await Promise.all([listApprovals(s.organizationId, view), countPendingApprovals(s.organizationId), canSelfVerify(db, s.organizationId, s.userId)]);
  const day = (d: Date) => formatDate(todayInTz(s.timezone, d));

  const actions = (r: Row) => {
    const c = COPY[r.type as ApprovalType];
    const paidOn = s.invoicesArrivePaid ? r.paidOn : null;
    if (!can(s, DECIDE_PERMISSION[r.type as ApprovalType])) return null;
    if (r.type === "payment_verification" && r.requestedBy === s.userId && !selfVerify) return <p className="text-[13px] text-muted">You recorded this payment, so someone else has to verify it.</p>;
    return (
      <div className="flex flex-wrap gap-2 sm:justify-end">
        <ConfirmAction action={decideApprovalAction.bind(null, r.id, "approve")} label={c.approve[0]} variant="primary" title={c.approve[1]} body={paidOn ? `It's recorded as paid on ${formatDate(paidOn)}.` : c.approve[2]} reason={{ label: "Note (optional)" }} />
        <ConfirmAction action={decideApprovalAction.bind(null, r.id, "reject")} label={c.reject[0]} danger title={c.reject[1]} body={c.reject[2]} reason={{ label: c.reject[3], required: c.reject[4] }} />
      </div>
    );
  };

  return (
    <>
      <PageHeader title="Approvals" description="Invoices, payments and renewals waiting for someone to decide." />
      <Panel>
        <div className="border-b border-line-soft px-5 py-3">
          <FilterTabs base="/approvals" param="view" current={view} items={[{ key: "waiting", label: "Waiting", count: waiting }, { key: "decided", label: "Decided" }]} />
        </div>
        {rows.length === 0 ? (
          view === "waiting" ? <EmptyState title="Nothing is waiting" body="Requests appear here when an invoice is sent for approval, a payment is recorded, or a renewal needs a decision." />
            : <EmptyState title="No decisions yet" body="Approved and declined requests are kept here." />
        ) : (
          <ul className="divide-y divide-line-soft">
            {rows.filter((r) => r.type in COPY).map((r) => {
              const c = COPY[r.type as ApprovalType];
              return (
                <li key={r.id} className="grid gap-x-6 gap-y-3 px-5 py-4 sm:grid-cols-[1fr_auto] sm:items-center">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-baseline gap-x-3">
                      <Link href={c.href(r.resourceId)} className="font-medium hover:text-primary">{r.title}</Link>
                      {r.amount && r.currency && <Money amount={r.amount} currency={r.currency} className="font-display text-[15px] font-bold" />}
                    </p>
                    <p className="mt-0.5 text-[13px] text-muted">
                      {r.requestedByName ? `Requested by ${r.requestedByName} on ${day(r.createdAt)}` : `Needs approval before it renews, since ${day(r.createdAt)}`}
                      {view === "waiting" && s.invoicesArrivePaid && r.paidOn && `. Paid on ${formatDate(r.paidOn)}`}
                      {view === "waiting" && r.dueAt && <>. <Due at={r.dueAt} today={today} /></>}
                    </p>
                    {view === "decided" && r.note && <p className="mt-1 text-[13px] text-ink-2">“{r.note}”</p>}
                  </div>
                  {view === "waiting" ? actions(r) : (
                    <div className="sm:text-right">
                      <Badge tone={r.status === "approved" ? "paid" : "neutral"}>{r.status === "approved" ? "Approved" : "Declined"}</Badge>
                      <p className="mt-1 text-[12.5px] text-muted">{r.resolvedByName ?? "Veltrix"}{r.resolvedAt && `, ${day(r.resolvedAt)}`}</p>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
    </>
  );
}
