import type { Metadata } from "next";
import { requirePageSession } from "@/lib/auth/guard";
import { listCurrencies, listReferenceOptions } from "@/server/queries/catalog";
import { createVendorAction } from "@/server/actions/vendors";
import { Panel, PageHeader, ButtonLink } from "@/components/ui/primitives";
import { ActionForm } from "@/components/forms/ActionForm";
import { VendorFields } from "../VendorFields";

export const metadata: Metadata = { title: "Add vendor" };

export default async function NewVendorPage() {
  const s = await requirePageSession("vendor:write");
  const [currencies, refs] = await Promise.all([listCurrencies(), listReferenceOptions(s.organizationId)]);
  return (
    <>
      <PageHeader title="Add vendor" />
      <Panel className="max-w-3xl p-6">
        <ActionForm action={createVendorAction} submitLabel="Add vendor" pendingLabel="Adding…"
          footer={<ButtonLink href="/vendors" variant="ghost">Cancel</ButtonLink>}>
          <VendorFields currencies={currencies} categories={refs.categories} baseCurrency={s.baseCurrency} withAliases />
        </ActionForm>
      </Panel>
    </>
  );
}
