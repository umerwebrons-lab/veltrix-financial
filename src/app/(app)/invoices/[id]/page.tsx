import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePageSession, can } from "@/lib/auth/guard";
import { getInvoiceDetail } from "@/server/queries/invoices";
import {
  approveInvoiceAction, markInvoicePaidAction, voidInvoiceAction, disputeInvoiceAction, createCreditNoteAction, creditNoteStatusAction,
} from "@/server/actions/invoices";
import { requestInvoiceApprovalAction } from "@/server/actions/renewals";
import { latestApproval } from "@/server/queries/renewals";
import { isUuid } from "@/lib/security/validation";
import { formatDate, todayInTz, daysBetween } from "@/lib/dates";
import { METHOD_LABEL } from "@/lib/format";
import { formatMoney, toDecimal } from "@/lib/money";
import { Panel, PanelHeader, PageHeader, Mono, ButtonLink, Field, Input, EmptyState } from "@/components/ui/primitives";
import { Table, Th, Td, Tr } from "@/components/ui/table";
import { StatusBadge, Badge } from "@/components/ui/status";
import { Money } from "@/components/ui/money";
import { ActionForm, ConfirmAction } from "@/components/forms/ActionForm";
import { PaidFields } from "@/components/forms/PaidFields";

export const metadata: Metadata = { title: "Invoice" };

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePageSession("invoice:read");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const d = await getInvoiceDetail(s.organizationId, id);
  if (!d) notFound();
  const i = d.invoice;
  const cur = i.currencyCode;
  const today = todayInTz(s.timezone);
  const payable = i.status === "open" || i.status === "partially_paid";
  const late = payable && i.dueDate && i.dueDate < today ? daysBetween(i.dueDate, today) : 0;
  const canApprove = can(s, "invoice:approve");
  const canWrite = can(s, "invoice:write");
  const request = i.status === "draft" ? await latestApproval(s.organizationId, "invoice_approval", i.id) : null;
  const activeAllocs = d.allocations.filter((a) => !a.reversedAt);
  const paidVerified = activeAllocs.filter((a) => a.paymentStatus === "verified").reduce((t, a) => t.plus(a.amount), toDecimal(0));
  const pending = activeAllocs.filter((a) => a.paymentStatus === "pending").reduce((t, a) => t.plus(a.amount), toDecimal(0));
  // Newest payment first.
  const lastPaid = activeAllocs.find((a) => a.paymentStatus === "verified");
  const rule = s.invoicesArrivePaid;
  const settled = d.allocations.some((a) => !a.reversedAt && a.settlesInvoiceId === i.id);
  const paidFields = <PaidFields today={today} on={i.paidOn ?? i.invoiceDate} method={i.paidMethod} account={i.paidAccount} />;
  const rest = toDecimal(d.balance).minus(pending);
  const credited = d.credits.filter((c) => c.status === "approved").reduce((t, c) => t.plus(c.amount), toDecimal(0));

  return (
    <>
      <PageHeader title={`Invoice ${i.invoiceNumber}`} actions={<StatusBadge status={late ? "overdue" : i.status} />} />
      <p className="-mt-4 mb-6 text-[14px] text-muted">
        <Link href={`/vendors/${d.vendor.id}`} className="font-medium text-ink-2 hover:text-primary">{d.vendor.name}</Link>
        {d.subscription?.id && <> · <Link href={`/subscriptions/${d.subscription.id}`} className="hover:text-primary">{d.subscription.name}</Link></>}
      </p>

      {i.status === "draft" && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-panel)] border border-line bg-surface px-5 py-4">
          <div>
            <p className="font-semibold">This invoice is a draft</p>
            {request?.status === "pending"
              ? <p className="text-[13px] text-muted">{request.requestedByName ?? "Someone"} asked for approval on {formatDate(todayInTz(s.timezone, request.createdAt))}. {rule && i.paidOn ? `It was paid on ${formatDate(i.paidOn)}, and is recorded as paid once approved.` : "It isn't counted as owed until then."}</p>
              : rule && i.paidOn ? <p className="text-[13px] text-muted">It was paid on {formatDate(i.paidOn)}, and is recorded as paid once it&apos;s approved.</p>
              : <p className="text-[13px] text-muted">It isn&apos;t counted as owed until it&apos;s approved. Check it against the original first.</p>}
            {request?.status === "rejected" && <p className="mt-1 text-[13px] text-warning-ink">Sent back by {request.resolvedByName}: {request.note}</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            {canWrite && <ButtonLink href={`/invoices/${i.id}/edit`} variant="secondary">Edit draft</ButtonLink>}
            {canWrite && !canApprove && request?.status !== "pending" && <ConfirmAction action={requestInvoiceApprovalAction.bind(null, i.id)} label="Request approval" variant="primary"
              title="Send for approval?" body="Everyone who can approve invoices is notified." />}
            {canApprove && rule && <ConfirmAction action={approveInvoiceAction.bind(null, i.id, "paid")} label="Approve as paid" variant="primary"
              title="Approve and record the payment?" body={`${formatMoney(i.totalAmount, cur)} is recorded as paid.`}>{paidFields}</ConfirmAction>}
            {canApprove && <ConfirmAction action={approveInvoiceAction.bind(null, i.id, "unpaid")} label={rule ? "Approve as unpaid" : "Approve"} confirmLabel="Approve" variant={rule ? "ghost" : "primary"}
              title={rule ? "Approve without a payment?" : "Approve this invoice?"} body="It becomes payable and counts toward outstanding balances." />}
          </div>
        </div>
      )}
      {i.status === "void" && (
        <div className="mb-6 rounded-[var(--radius-panel)] border border-line bg-wash px-5 py-4 text-[13.5px]">
          <p className="font-semibold">Voided {i.voidedAt ? formatDate(i.voidedAt.toISOString()) : ""}{d.voidedByName && ` by ${d.voidedByName}`}</p>
          {i.voidReason && <p className="mt-0.5 text-ink-2">{i.voidReason}</p>}
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
        <div className="flex min-w-0 flex-col gap-6">
          <Panel>
            <PanelHeader title="Lines" />
            <Table>
              <thead><tr><Th>Description</Th><Th align="right">Qty</Th><Th align="right">Unit price</Th><Th align="right">Amount</Th></tr></thead>
              <tbody>
                {d.lines.map((l) => (
                  <Tr key={l.id}>
                    <Td>{l.description}</Td>
                    <Td align="right">{toDecimal(l.quantity).toString()}</Td>
                    <Td align="right"><Money amount={l.unitAmount} currency={cur} /></Td>
                    <Td align="right"><Money amount={l.lineTotal} currency={cur} /></Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
            <dl className="ml-auto grid max-w-xs grid-cols-[1fr_auto] gap-x-6 gap-y-1.5 px-5 py-4 text-[13.5px]">
              <dt className="text-muted">Subtotal</dt><dd className="text-right"><Money amount={i.subtotal} currency={cur} /></dd>
              {toDecimal(i.discountAmount).gt(0) && <><dt className="text-muted">Discount</dt><dd className="text-right">−<Money amount={i.discountAmount} currency={cur} /></dd></>}
              {toDecimal(i.taxAmount).gt(0) && <><dt className="text-muted">Tax</dt><dd className="text-right"><Money amount={i.taxAmount} currency={cur} /></dd></>}
              <dt className="border-t border-line pt-2 font-semibold">Total</dt>
              <dd className="border-t border-line pt-2 text-right font-display text-[17px] font-extrabold"><Money amount={i.totalAmount} currency={cur} /></dd>
            </dl>
          </Panel>

          <Panel>
            <PanelHeader title="Payments applied" description="Only verified payments reduce the balance."
              actions={payable && can(s, "payment:write") && <ButtonLink href={`/payments/new?vendor=${d.vendor.id}&invoice=${i.id}`} variant="secondary">Record payment</ButtonLink>} />
            {d.allocations.length === 0 ? <EmptyState title="No payments yet" body="Payments applied to this invoice will appear here." /> : (
              <Table>
                <thead><tr><Th>Payment</Th><Th>Method</Th><Th>Status</Th><Th align="right">Applied</Th></tr></thead>
                <tbody>{d.allocations.map((a) => (
                  <Tr key={a.id} className={a.reversedAt ? "opacity-60" : undefined}>
                    <Td><Link href={`/payments/${a.paymentId}`} className="hover:text-primary">{formatDate(a.paymentDate)}</Link>{a.reference && <p><Mono>{a.reference}</Mono></p>}</Td>
                    <Td className="text-ink-2">{METHOD_LABEL[a.method] ?? a.method}</Td>
                    <Td>{a.reversedAt ? <Badge>Allocation reversed</Badge> : <StatusBadge status={a.paymentStatus} />}</Td>
                    <Td align="right" className={a.reversedAt ? "line-through" : undefined}><Money amount={a.amount} currency={cur} /></Td>
                  </Tr>
                ))}</tbody>
              </Table>
            )}
          </Panel>

          <Panel>
            <PanelHeader title="Credit notes" description="Approved credits reduce what's owed on this invoice." />
            {d.credits.length > 0 && (
              <ul className="divide-y divide-line-soft">
                {d.credits.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                    <div>
                      <p className="font-medium"><Money amount={c.amount} currency={c.currencyCode} />{c.creditNumber && <Mono className="ml-2">{c.creditNumber}</Mono>}</p>
                      <p className="text-[12.5px] text-muted">{formatDate(c.issueDate)}{c.reason && ` · ${c.reason}`}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusBadge status={c.status === "approved" ? "verified" : c.status} />
                      {canApprove && c.status === "draft" && <ConfirmAction action={creditNoteStatusAction.bind(null, c.id, "approve")} label="Approve" title="Approve this credit?" />}
                      {canApprove && c.status !== "void" && <ConfirmAction action={creditNoteStatusAction.bind(null, c.id, "void")} label="Void" variant="ghost" danger title="Void this credit note?" />}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {canWrite && (payable || i.status === "disputed") && (
              <details className={d.credits.length ? "border-t border-line-soft" : undefined}>
                <summary className="cursor-pointer px-5 py-3 text-[13.5px] font-medium text-primary">Add a credit note</summary>
                <div className="px-5 pb-5">
                  <ActionForm action={createCreditNoteAction.bind(null, i.id, d.vendor.id, cur)} submitLabel="Add credit note" resetOnSuccess>
                    <div className="grid gap-4 sm:grid-cols-3">
                      <Field label={`Amount (${cur})`} htmlFor="camount"><Input id="camount" name="amount" required inputMode="decimal" className="num" /></Field>
                      <Field label="Issue date" htmlFor="issueDate"><Input id="issueDate" name="issueDate" type="date" required defaultValue={today} /></Field>
                      <Field label="Credit number" htmlFor="creditNumber"><Input id="creditNumber" name="creditNumber" maxLength={100} className="font-mono" /></Field>
                      <Field label="Reason" htmlFor="creason" className="sm:col-span-3"><Input id="creason" name="reason" maxLength={500} /></Field>
                    </div>
                  </ActionForm>
                </div>
              </details>
            )}
            {d.credits.length === 0 && !(canWrite && (payable || i.status === "disputed")) && <p className="px-5 py-4 text-[13px] text-muted">None.</p>}
          </Panel>
        </div>

        <aside className="flex flex-col gap-6">
          <Panel className="p-5">
            <p className="text-[13px] text-muted">{i.status === "paid" && lastPaid ? "Paid" : "Balance due"}</p>
            <p className={`mt-1 font-display text-[28px] font-extrabold tracking-[-0.03em] ${late ? "text-danger-ink" : ""}`}>
              {["draft", "void"].includes(i.status) ? "—" : <Money amount={i.status === "paid" && lastPaid ? paidVerified.toString() : d.balance} currency={cur} />}
            </p>
            {i.status === "paid" && lastPaid && <p className="text-[13px] text-success-ink">{formatDate(lastPaid.paymentDate)}, {METHOD_LABEL[lastPaid.method] ?? lastPaid.method}{lastPaid.account && ` (${lastPaid.account})`}</p>}
            {rule && payable && rest.gt(0) && can(s, "payment:write") && can(s, "payment:verify") && (
              <div className="mt-4"><ConfirmAction action={markInvoicePaidAction.bind(null, i.id)} label="Mark as paid" variant="primary" title="Record the payment?"
                body={`${formatMoney(rest, cur)} is recorded as paid.`}>{paidFields}</ConfirmAction></div>
            )}
            {late > 0 && <p className="text-[13px] font-medium text-danger-ink">{late} {late === 1 ? "day" : "days"} overdue</p>}
            <dl className="mt-4 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1.5 border-t border-line-soft pt-4 text-[13px]">
              <dt className="text-muted">Total</dt><dd className="text-right"><Money amount={i.totalAmount} currency={cur} /></dd>
              <dt className="text-muted">Verified payments</dt><dd className="text-right"><Money amount={paidVerified.toString()} currency={cur} /></dd>
              <dt className="text-muted">Approved credits</dt><dd className="text-right"><Money amount={credited.toString()} currency={cur} /></dd>
              {pending.gt(0) && <><dt className="text-warning-ink">Awaiting verification</dt><dd className="text-right text-warning-ink"><Money amount={pending.toString()} currency={cur} /></dd></>}
            </dl>
          </Panel>

          <Panel className="p-5 text-[13px]">
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
              <dt className="text-muted">Invoice date</dt><dd>{formatDate(i.invoiceDate)}</dd>
              <dt className="text-muted">Due</dt><dd>{formatDate(i.dueDate)}</dd>
              <dt className="text-muted">Service period</dt><dd>{i.periodStart || i.periodEnd ? `${formatDate(i.periodStart)} – ${formatDate(i.periodEnd)}` : "—"}</dd>
              <dt className="text-muted">Category</dt><dd>{d.category ?? "—"}</dd>
              <dt className="text-muted">Entered by</dt><dd>{d.createdByName ?? "—"}</dd>
              {i.documentId && <><dt className="text-muted">Source file</dt><dd><Link href={`/documents/${i.documentId}`} className="text-primary hover:underline">View document</Link></dd></>}
              <dt className="text-muted">Approved</dt><dd>{i.approvedAt ? `${formatDate(i.approvedAt.toISOString())}${d.approvedByName ? `, ${d.approvedByName}` : ""}` : "—"}</dd>
            </dl>
            {i.notes && <p className="mt-3 whitespace-pre-line border-t border-line-soft pt-3 text-ink-2">{i.notes}</p>}
          </Panel>

          {canApprove && i.status !== "void" && i.status !== "draft" && (
            <Panel className="flex flex-wrap gap-2 p-5">
              {payable && <ConfirmAction action={disputeInvoiceAction.bind(null, i.id, true)} label="Mark disputed" title="Dispute this invoice?"
                body="Disputed invoices can't take payments until the dispute is resolved." reason={{ label: "What's wrong?", required: true }} />}
              {i.status === "disputed" && <ConfirmAction action={disputeInvoiceAction.bind(null, i.id, false)} label="Resolve dispute" variant="primary" title="Resolve the dispute?" reason={{ label: "Resolution note" }} />}
              <ConfirmAction action={voidInvoiceAction.bind(null, i.id)} label="Void invoice" variant="ghost" danger title="Void this invoice?"
                body={settled ? "Voided invoices stay on record. The payment recorded with it is reversed too, and its file goes back to Documents." : "Voided invoices stay on record but no longer count as owed. Payments must be reversed first."} reason={{ label: "Reason", required: true }} />
            </Panel>
          )}
          {canApprove && i.status === "draft" && (
            <Panel className="p-5">
              <ConfirmAction action={voidInvoiceAction.bind(null, i.id)} label="Discard draft" variant="ghost" danger title="Discard this draft?"
                body="It's kept as void for the audit trail." reason={{ label: "Reason", required: true }} />
            </Panel>
          )}
        </aside>
      </div>
    </>
  );
}
