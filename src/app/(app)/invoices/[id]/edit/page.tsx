import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { requirePageSession, can } from "@/lib/auth/guard";
import { getInvoiceDetail } from "@/server/queries/invoices";
import { listCurrencies, listReferenceOptions } from "@/server/queries/catalog";
import { listVendorOptions } from "@/server/domain/vendors";
import { listSubscriptionOptions } from "@/server/queries/subscriptions";
import { updateInvoiceAction } from "@/server/actions/invoices";
import { isUuid } from "@/lib/security/validation";
import { todayInTz } from "@/lib/dates";
import { Panel, PageHeader } from "@/components/ui/primitives";
import { InvoiceForm } from "../../InvoiceForm";

export const metadata: Metadata = { title: "Edit draft invoice" };

export default async function EditInvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePageSession("invoice:write");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const d = await getInvoiceDetail(s.organizationId, id);
  if (!d) notFound();
  if (d.invoice.status !== "draft") redirect(`/invoices/${id}`);
  const i = d.invoice;
  const [vendors, subscriptions, currencies, refs] = await Promise.all([
    listVendorOptions(s.organizationId, [i.vendorId]), listSubscriptionOptions(s.organizationId), listCurrencies(), listReferenceOptions(s.organizationId),
  ]);
  return (
    <>
      <PageHeader title={`Edit draft ${i.invoiceNumber}`} />
      <Panel className="max-w-5xl p-6">
        <InvoiceForm action={updateInvoiceAction.bind(null, id)} submitLabel="Save draft" vendors={vendors} subscriptions={subscriptions}
          categories={refs.categories} currencies={currencies} today={todayInTz(s.timezone)} cancelHref={`/invoices/${id}`}
          paidRule={s.invoicesArrivePaid ? { canConfirm: can(s, "invoice:approve"), initial: i.paidOn ? { on: i.paidOn, method: i.paidMethod, account: i.paidAccount } : null } : undefined}
          initial={{ ...i, currency: i.currencyCode, lines: d.lines }} />
      </Panel>
    </>
  );
}
