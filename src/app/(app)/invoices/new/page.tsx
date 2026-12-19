import type { Metadata } from "next";
import { requirePageSession, can } from "@/lib/auth/guard";
import { listCurrencies, listReferenceOptions } from "@/server/queries/catalog";
import { listVendorOptions } from "@/server/domain/vendors";
import { listSubscriptionOptions } from "@/server/queries/subscriptions";
import { createInvoiceAction } from "@/server/actions/invoices";
import { isUuid } from "@/lib/security/validation";
import { todayInTz } from "@/lib/dates";
import { Panel, PageHeader, EmptyState, ButtonLink } from "@/components/ui/primitives";
import { InvoiceForm } from "../InvoiceForm";

export const metadata: Metadata = { title: "Add invoice" };

export default async function NewInvoicePage({ searchParams }: { searchParams: Promise<{ vendor?: string; subscription?: string }> }) {
  const s = await requirePageSession("invoice:write");
  const sp = await searchParams;
  const [vendors, subscriptions, currencies, refs] = await Promise.all([
    listVendorOptions(s.organizationId), listSubscriptionOptions(s.organizationId), listCurrencies(), listReferenceOptions(s.organizationId),
  ]);
  if (vendors.length === 0) {
    return (<><PageHeader title="Add invoice" />
      <Panel><EmptyState title="Add a vendor first" body="Every invoice belongs to a vendor." action={<ButtonLink href="/vendors/new">Add vendor</ButtonLink>} /></Panel></>);
  }
  const vendorId = isUuid(sp.vendor) && vendors.some((v) => v.id === sp.vendor) ? sp.vendor : undefined;
  const subscriptionId = isUuid(sp.subscription) && subscriptions.some((x) => x.id === sp.subscription && x.vendorId === vendorId) ? sp.subscription : undefined;
  const v = vendors.find((x) => x.id === vendorId);

  return (
    <>
      <PageHeader title="Add invoice" description="Enter the invoice as printed, or upload the file in Documents and have the details read for you." />
      <Panel className="max-w-5xl p-6">
        <InvoiceForm action={createInvoiceAction} submitLabel="Save draft" vendors={vendors} subscriptions={subscriptions}
          categories={refs.categories} currencies={currencies} today={todayInTz(s.timezone)} cancelHref="/invoices"
          paidRule={s.invoicesArrivePaid ? { canConfirm: can(s, "invoice:approve") } : undefined}
          initial={{ vendorId, subscriptionId, currency: v?.defaultCurrency ?? s.baseCurrency, categoryId: v?.defaultCategoryId }} />
      </Panel>
    </>
  );
}
