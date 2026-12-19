import type { Metadata } from "next";
import { requirePageSession } from "@/lib/auth/guard";
import { listCurrencies } from "@/server/queries/catalog";
import { listProviders } from "@/server/queries/web-assets";
import { createWebAssetAction } from "@/server/actions/web-assets";
import { ButtonLink, PageHeader, Panel } from "@/components/ui/primitives";
import { ActionForm } from "@/components/forms/ActionForm";
import { AssetFields } from "../AssetFields";

export const metadata: Metadata = { title: "Add domain or hosting" };

export default async function NewAssetPage({ searchParams }: { searchParams: Promise<{ kind?: string }> }) {
  const s = await requirePageSession("subscription:write");
  const { kind } = await searchParams;
  const [currencies, providers] = await Promise.all([listCurrencies(), listProviders(s.organizationId)]);
  return (
    <>
      <PageHeader title="Add domain or hosting" />
      <Panel className="max-w-3xl p-6">
        <ActionForm action={createWebAssetAction} submitLabel="Add entry" pendingLabel="Adding…" footer={<ButtonLink href="/domains" variant="ghost">Cancel</ButtonLink>}>
          <AssetFields kind={kind === "hosting" ? "hosting" : "domain"} currencies={currencies} providers={providers} baseCurrency={s.baseCurrency} />
          <label className="flex items-center gap-2.5 text-[13.5px]"><input type="checkbox" name="then" value="another" className="size-4 accent-primary" />Stay here to add another one</label>
        </ActionForm>
      </Panel>
    </>
  );
}
