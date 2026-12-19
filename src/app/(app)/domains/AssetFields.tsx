import { Field, Input, Select, Textarea } from "@/components/ui/primitives";
import { CurrencyOptions } from "@/components/forms/options";
import { toDecimal, minorUnits } from "@/lib/money";
import { ASSET_KINDS, ASSET_KIND_LABELS, ASSET_STATUSES, ASSET_STATUS_LABELS } from "@/lib/web-assets";
import type { WebAsset } from "@/server/queries/web-assets";

export const plainAmount = (amount: string, currency: string) => toDecimal(amount).toFixed(minorUnits(currency));

/** Same order as the columns of the list. */
export function AssetFields({ a, kind, currencies, providers, baseCurrency }: {
  a?: WebAsset; kind?: "domain" | "hosting"; currencies: { code: string; name: string }[]; providers: string[]; baseCurrency: string;
}) {
  const years = !a || a.termMonths % 12 === 0;
  return (
    <div className="grid gap-4 sm:grid-cols-6">
      <Field label="Type" htmlFor="kind" className="sm:col-span-2">
        <Select id="kind" name="kind" defaultValue={a?.kind ?? kind ?? "domain"}>{ASSET_KINDS.map((k) => <option key={k} value={k}>{ASSET_KIND_LABELS[k]}</option>)}</Select>
      </Field>
      <Field label="Domain or hosting plan" htmlFor="name" className="sm:col-span-4">
        <Input id="name" name="name" required maxLength={253} defaultValue={a?.name} placeholder="example.com" autoComplete="off" spellCheck={false} />
      </Field>
      <Field label="Status" htmlFor="status" className="sm:col-span-2">
        <Select id="status" name="status" defaultValue={a?.status ?? "active"}>{ASSET_STATUSES.map((s) => <option key={s} value={s}>{ASSET_STATUS_LABELS[s]}</option>)}</Select>
      </Field>
      <Field label="Auto-renew" htmlFor="autoRenew" className="sm:col-span-4" hint="Whether the provider charges and renews it by itself.">
        <Select id="autoRenew" name="autoRenew" defaultValue={String(a?.autoRenew ?? true)}><option value="true">Enabled</option><option value="false">Disabled</option></Select>
      </Field>
      <Field label="Provider" htmlFor="provider" className="sm:col-span-3">
        <Input id="provider" name="provider" required maxLength={120} defaultValue={a?.provider} list="providers" placeholder="Namecheap" autoComplete="off" />
        <datalist id="providers">{providers.map((p) => <option key={p} value={p} />)}</datalist>
      </Field>
      <Field label="Username" htmlFor="accountUsername" className="sm:col-span-3" hint="Login name only. Keep passwords in a password manager.">
        <Input id="accountUsername" name="accountUsername" maxLength={200} defaultValue={a?.accountUsername ?? ""} autoComplete="off" spellCheck={false} />
      </Field>
      <Field label="Renewal cost" htmlFor="renewalCost" className="sm:col-span-2">
        <Input id="renewalCost" name="renewalCost" required inputMode="decimal" className="num" defaultValue={a ? plainAmount(a.renewalCost, a.currencyCode) : undefined} placeholder="0.00" autoComplete="off" />
      </Field>
      <Field label="Currency" htmlFor="currency" className="sm:col-span-4">
        <Select id="currency" name="currency" defaultValue={a?.currencyCode ?? baseCurrency}><CurrencyOptions items={currencies} /></Select>
      </Field>
      <Field label="Tenure" htmlFor="termCount" className="sm:col-span-3">
        <div className="flex gap-2">
          <Input id="termCount" name="termCount" type="number" required min={1} max={120} step={1} defaultValue={a ? (years ? a.termMonths / 12 : a.termMonths) : 1} className="num w-20" />
          <Select name="termUnit" aria-label="Tenure unit" defaultValue={years ? "year" : "month"}><option value="year">years</option><option value="month">months</option></Select>
        </div>
      </Field>
      <Field label="Expiration or renewal date" htmlFor="expiresOn" className="sm:col-span-3">
        <Input id="expiresOn" name="expiresOn" type="date" required defaultValue={a?.expiresOn} />
      </Field>
      <Field label="Comments" htmlFor="notes" className="sm:col-span-6">
        <Textarea id="notes" name="notes" maxLength={2000} defaultValue={a?.notes ?? ""} />
      </Field>
    </div>
  );
}
