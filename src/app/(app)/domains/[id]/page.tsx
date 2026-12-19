import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requirePageSession } from "@/lib/auth/guard";
import { todayInTz } from "@/lib/dates";
import { isUuid } from "@/lib/security/validation";
import { assetState } from "@/lib/web-assets";
import { listCurrencies } from "@/server/queries/catalog";
import { getWebAsset, listProviders } from "@/server/queries/web-assets";
import { updateWebAssetAction } from "@/server/actions/web-assets";
import { ButtonLink, PageHeader, Panel } from "@/components/ui/primitives";
import { ActionForm } from "@/components/forms/ActionForm";
import { DeleteAsset, RenewAsset } from "../AssetActions";
import { AssetFields } from "../AssetFields";
import { AssetBadge } from "../state";

export const metadata: Metadata = { title: "Edit domain or hosting" };

export default async function AssetPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePageSession("subscription:write");
  const { id } = await params;
  const a = isUuid(id) ? await getWebAsset(s.organizationId, id) : null;
  if (!a) notFound();
  const today = todayInTz(s.timezone);
  const [currencies, providers] = await Promise.all([listCurrencies(), listProviders(s.organizationId)]);
  const warning = a.status === "not_renewing" && a.autoRenew && a.expiresOn >= today
    ? `This is marked as not renewing, but auto-renew is on. Turn it off at ${a.provider}, or it will be charged.`
    : assetState(a, today) === "check" ? `It should have renewed by itself. Check it at ${a.provider}, then mark it as renewed.` : null;
  return (
    <>
      <PageHeader title={a.name} actions={<><AssetBadge a={a} today={today} />{a.status !== "cancelled" && <RenewAsset a={a} />}<DeleteAsset a={a} /></>} />
      {warning && <p className="mb-4 max-w-3xl rounded-[var(--radius-control)] border border-warning/30 bg-warning-soft px-4 py-2.5 text-[13.5px] text-warning-ink">{warning}</p>}
      <Panel className="max-w-3xl p-6">
        {/* Remounts after renewing, so the form shows the new date. */}
        <ActionForm key={a.updatedAt.getTime()} action={updateWebAssetAction.bind(null, a.id)} submitLabel="Save changes" footer={<ButtonLink href="/domains" variant="ghost">Back to list</ButtonLink>}>
          <AssetFields a={a} currencies={currencies} providers={providers} baseCurrency={s.baseCurrency} />
        </ActionForm>
      </Panel>
    </>
  );
}
