import type { Metadata } from "next";
import { randomUUID } from "node:crypto";
import { requirePageSession } from "@/lib/auth/guard";
import { listCurrencies } from "@/server/queries/catalog";
import { listVendorOptions } from "@/server/domain/vendors";
import { listAllocatableInvoices } from "@/server/queries/invoices";
import { recordPaymentAction } from "@/server/actions/payments";
import { isUuid } from "@/lib/security/validation";
import { todayInTz } from "@/lib/dates";
import { Panel, PageHeader, EmptyState, ButtonLink } from "@/components/ui/primitives";
import { PaymentForm } from "../PaymentForm";

export const metadata: Metadata = { title: "Record payment" };

export default async function NewPaymentPage({ searchParams }: { searchParams: Promise<{ vendor?: string; invoice?: string }> }) {
  const s = await requirePageSession("payment:write");
  const sp = await searchParams;
  const [vendors, currencies, invoices] = await Promise.all([
    listVendorOptions(s.organizationId), listCurrencies(), listAllocatableInvoices(s.organizationId),
  ]);
  if (vendors.length === 0) {
    return (<><PageHeader title="Record payment" />
      <Panel><EmptyState title="Add a vendor first" body="Payments are made to vendors." action={<ButtonLink href="/vendors/new">Add vendor</ButtonLink>} /></Panel></>);
  }
  const vendorId = isUuid(sp.vendor) && vendors.some((v) => v.id === sp.vendor) ? sp.vendor : undefined;
  const inv = isUuid(sp.invoice) ? invoices.find((i) => i.id === sp.invoice && i.vendorId === vendorId) : undefined;
  const currency = inv?.currency ?? vendors.find((v) => v.id === vendorId)?.defaultCurrency ?? s.baseCurrency;

  return (
    <>
      <PageHeader title="Record payment" description="Record money that has left your account. Recording an invoice is not the same as paying it." />
      <Panel className="max-w-5xl p-6">
        <PaymentForm action={recordPaymentAction} vendors={vendors} currencies={currencies} invoices={invoices}
          today={todayInTz(s.timezone)} preset={{ vendorId, invoiceId: inv?.id, currency }} idempotencyKey={randomUUID()} />
      </Panel>
    </>
  );
}
