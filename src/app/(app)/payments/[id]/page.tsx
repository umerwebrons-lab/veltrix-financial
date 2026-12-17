import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePageSession, can } from "@/lib/auth/guard";
import { getPaymentDetail } from "@/server/queries/payments";
import { listAllocatableInvoices } from "@/server/queries/invoices";
import {
  verifyPaymentAction, failPaymentAction, reversePaymentAction, allocatePaymentAction, reverseAllocationAction, recordRefundAction, refundStatusAction,
} from "@/server/actions/payments";
import { isUuid } from "@/lib/security/validation";
import { formatDate, todayInTz } from "@/lib/dates";
import { METHOD_LABEL } from "@/lib/format";
import { toDecimal, Decimal, minorUnits } from "@/lib/money";
import { Panel, PanelHeader, PageHeader, Mono, Field, Input, EmptyState } from "@/components/ui/primitives";
import { Table, Th, Td, Tr } from "@/components/ui/table";
import { StatusBadge, Badge } from "@/components/ui/status";
import { Money } from "@/components/ui/money";
import { ActionForm, ConfirmAction } from "@/components/forms/ActionForm";
import { AllocationRows } from "../AllocationPicker";

export const metadata: Metadata = { title: "Payment" };

export default async function PaymentPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePageSession("payment:read");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const d = await getPaymentDetail(s.organizationId, id);
  if (!d) notFound();
  const p = d.payment;
  const cur = p.currencyCode;
  const today = todayInTz(s.timezone);
  const active = d.allocations.filter((a) => !a.reversedAt);
  const allocated = active.reduce((t, a) => t.plus(a.amount), new Decimal(0));
  const unallocated = toDecimal(p.amount).minus(allocated);
  const refunded = d.refunds.filter((r) => r.status !== "void").reduce((t, r) => t.plus(r.amount), new Decimal(0));
  const live = p.status === "pending" || p.status === "verified";
  const ownRecord = p.createdBy === s.userId;
  const invoices = live && can(s, "payment:write") && unallocated.gt(0) ? await listAllocatableInvoices(s.organizationId, p.vendorId) : [];

  return (
    <>
      <PageHeader title={`Payment to ${d.vendor.name}`} actions={<StatusBadge status={p.status} />} />
      <p className="-mt-4 mb-6 text-[14px] text-muted">{formatDate(p.paymentDate)} · {METHOD_LABEL[p.method] ?? p.method}{p.reference && <> · <Mono>{p.reference}</Mono></>}</p>

      {p.status === "pending" && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-panel)] border border-warning/30 bg-warning-soft px-5 py-4">
          <div className="max-w-xl">
            <p className="font-semibold text-warning-ink">Waiting for verification</p>
            <p className="text-[13px] text-ink-2">Check this payment against the bank or card statement. Until it&apos;s verified it doesn&apos;t reduce any invoice balance.
              {ownRecord && " You recorded it, so someone else should verify it."}</p>
          </div>
          {can(s, "payment:verify") && (
            <div className="flex flex-wrap gap-2">
              <ConfirmAction action={verifyPaymentAction.bind(null, p.id)} label="Verify payment" variant="primary" title="Verify this payment?"
                body="Confirm the money left your account. Applied invoices will be updated." reason={{ label: "Verification note (optional)", placeholder: "e.g. Matched to statement line 14 Nov" }} />
              <ConfirmAction action={failPaymentAction.bind(null, p.id)} label="Mark failed" variant="ghost" danger title="Mark as failed?"
                body="Use this when the payment never cleared. Reserved amounts are released." reason={{ label: "Reason", required: true }} />
            </div>
          )}
        </div>
      )}
      {(p.status === "reversed" || p.status === "failed") && p.reversalReason && (
        <div className="mb-6 rounded-[var(--radius-panel)] border border-line bg-wash px-5 py-4 text-[13.5px]">
          <p className="font-semibold">{p.status === "reversed" ? `Reversed ${p.reversedAt ? formatDate(p.reversedAt.toISOString()) : ""}${d.reversedByName ? ` by ${d.reversedByName}` : ""}` : "Payment failed"}</p>
          <p className="mt-0.5 text-ink-2">{p.reversalReason}</p>
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
        <div className="flex min-w-0 flex-col gap-6">
          <Panel>
            <PanelHeader title="Applied to invoices" />
            {d.allocations.length === 0 ? <EmptyState title="Not applied yet" body="Apply this payment to invoices so their balances update once it's verified." /> : (
              <Table>
                <thead><tr><Th>Invoice</Th><Th>Invoice status</Th><Th align="right">Applied</Th><Th><span className="sr-only">Actions</span></Th></tr></thead>
                <tbody>{d.allocations.map((a) => (
                  <Tr key={a.id} className={a.reversedAt ? "opacity-60" : undefined}>
                    <Td><Link href={`/invoices/${a.invoiceId}`} className="hover:text-primary"><Mono className="text-ink">{a.invoiceNumber}</Mono></Link>
                      {a.reversedAt && <p className="text-[12px] text-muted">Reversed: {a.reversalReason}</p>}</Td>
                    <Td>{a.reversedAt ? <Badge>Allocation reversed</Badge> : <StatusBadge status={a.invoiceStatus} />}</Td>
                    <Td align="right" className={a.reversedAt ? "line-through" : undefined}><Money amount={a.amount} currency={cur} /></Td>
                    <Td className="text-right">
                      {!a.reversedAt && live && can(s, "payment:reverse") && (
                        <ConfirmAction action={reverseAllocationAction.bind(null, a.id)} label="Reverse" variant="ghost" danger title="Reverse this allocation?"
                          body="The amount becomes unallocated on this payment and the invoice balance re-opens." reason={{ label: "Reason", required: true }} />
                      )}
                    </Td>
                  </Tr>
                ))}</tbody>
              </Table>
            )}
            {invoices.length > 0 && (
              <details className="border-t border-line-soft">
                <summary className="cursor-pointer px-5 py-3 text-[13.5px] font-medium text-primary">Apply to more invoices</summary>
                <div className="px-5 pb-5">
                  <ActionForm action={allocatePaymentAction.bind(null, p.id)} submitLabel="Save allocations">
                    <AllocationRows invoices={invoices} currency={cur} available={unallocated} />
                  </ActionForm>
                </div>
              </details>
            )}
          </Panel>

          {p.status === "verified" || d.refunds.length > 0 ? (
            <Panel>
              <PanelHeader title="Refunds" description="Money the vendor returned from this payment." />
              {d.refunds.length > 0 && (
                <ul className="divide-y divide-line-soft">
                  {d.refunds.map((r) => (
                    <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                      <div>
                        <p className="font-medium"><Money amount={r.amount} currency={r.currencyCode} /></p>
                        <p className="text-[12.5px] text-muted">{formatDate(r.refundDate)}{r.reason && ` · ${r.reason}`}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <StatusBadge status={r.status === "confirmed" ? "verified" : r.status} />
                        {can(s, "payment:verify") && r.status === "pending" && <ConfirmAction action={refundStatusAction.bind(null, r.id, "confirmed")} label="Confirm" title="Confirm the refund was received?" />}
                        {can(s, "payment:verify") && r.status !== "void" && <ConfirmAction action={refundStatusAction.bind(null, r.id, "void")} label="Void" variant="ghost" danger title="Void this refund?" />}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              {p.status === "verified" && can(s, "payment:write") && toDecimal(p.amount).gt(refunded) && (
                <details className={d.refunds.length ? "border-t border-line-soft" : undefined}>
                  <summary className="cursor-pointer px-5 py-3 text-[13.5px] font-medium text-primary">Record a refund</summary>
                  <div className="px-5 pb-5">
                    <ActionForm action={recordRefundAction.bind(null, p.id)} submitLabel="Record refund" resetOnSuccess>
                      <div className="grid gap-4 sm:grid-cols-2">
                        <Field label={`Amount (${cur})`} htmlFor="ramount" hint={`Up to ${toDecimal(p.amount).minus(refunded).toFixed(minorUnits(cur))}`}><Input id="ramount" name="amount" required inputMode="decimal" className="num" /></Field>
                        <Field label="Received on" htmlFor="refundDate"><Input id="refundDate" name="refundDate" type="date" required defaultValue={today} /></Field>
                        <Field label="Reason" htmlFor="rreason" className="sm:col-span-2"><Input id="rreason" name="reason" maxLength={500} /></Field>
                      </div>
                    </ActionForm>
                  </div>
                </details>
              )}
            </Panel>
          ) : null}
        </div>

        <aside className="flex flex-col gap-6">
          <Panel className="p-5">
            <p className="text-[13px] text-muted">Amount</p>
            <p className="mt-1 font-display text-[28px] font-extrabold tracking-[-0.03em]"><Money amount={p.amount} currency={cur} /></p>
            <dl className="mt-4 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1.5 border-t border-line-soft pt-4 text-[13px]">
              <dt className="text-muted">Applied</dt><dd className="text-right"><Money amount={allocated.toString()} currency={cur} /></dd>
              <dt className="text-muted">Unallocated</dt><dd className="text-right"><Money amount={unallocated.toString()} currency={cur} /></dd>
              {refunded.gt(0) && <><dt className="text-muted">Refunds</dt><dd className="text-right"><Money amount={refunded.toString()} currency={cur} /></dd></>}
            </dl>
          </Panel>
          <Panel className="p-5 text-[13px]">
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
              <dt className="text-muted">Vendor</dt><dd><Link href={`/vendors/${d.vendor.id}`} className="hover:text-primary">{d.vendor.name}</Link></dd>
              <dt className="text-muted">Paid from</dt><dd>{p.accountNickname ?? "—"}</dd>
              <dt className="text-muted">Recorded by</dt><dd>{d.createdByName ?? "—"}</dd>
              <dt className="text-muted">Verified</dt><dd>{p.verifiedAt ? `${formatDate(p.verifiedAt.toISOString())}${d.verifiedByName ? `, ${d.verifiedByName}` : ""}` : "—"}</dd>
              {p.verificationNote && <><dt className="text-muted">Note</dt><dd>{p.verificationNote}</dd></>}
            </dl>
            {p.notes && <p className="mt-3 whitespace-pre-line border-t border-line-soft pt-3 text-ink-2">{p.notes}</p>}
          </Panel>
          {p.status === "verified" && can(s, "payment:reverse") && (
            <Panel className="p-5">
              <ConfirmAction action={reversePaymentAction.bind(null, p.id)} label="Reverse payment" variant="ghost" danger title="Reverse this payment?"
                body="For bounced transfers or chargebacks. All allocations are reversed and invoice balances re-open." reason={{ label: "Reason", required: true }} />
            </Panel>
          )}
        </aside>
      </div>
    </>
  );
}
