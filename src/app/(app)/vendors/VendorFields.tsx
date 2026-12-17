import { Field, Input, Select, Textarea } from "@/components/ui/primitives";
import { CurrencyOptions, Options } from "@/components/forms/options";

type Vendor = {
  name?: string; website?: string | null; billingEmail?: string | null; billingCountry?: string | null; defaultCurrency?: string;
  taxReference?: string | null; defaultCategoryId?: string | null; notes?: string | null;
};

export function VendorFields({ v = {}, currencies, categories, baseCurrency, withAliases }: {
  v?: Vendor; currencies: { code: string; name: string }[]; categories: { id: string; name: string }[]; baseCurrency: string; withAliases?: boolean;
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Vendor name" htmlFor="name" className="sm:col-span-2">
        <Input id="name" name="name" required maxLength={200} defaultValue={v.name} autoComplete="off" />
      </Field>
      <Field label="Default currency" htmlFor="defaultCurrency" hint="Used as the default for new invoices and payments.">
        <Select id="defaultCurrency" name="defaultCurrency" defaultValue={v.defaultCurrency ?? baseCurrency}><CurrencyOptions items={currencies} /></Select>
      </Field>
      <Field label="Default category" htmlFor="defaultCategoryId">
        <Select id="defaultCategoryId" name="defaultCategoryId" defaultValue={v.defaultCategoryId ?? ""}><Options items={categories} placeholder="None" /></Select>
      </Field>
      <Field label="Website" htmlFor="website">
        <Input id="website" name="website" maxLength={300} defaultValue={v.website ?? ""} placeholder="example.com" />
      </Field>
      <Field label="Billing email" htmlFor="billingEmail">
        <Input id="billingEmail" name="billingEmail" type="email" maxLength={254} defaultValue={v.billingEmail ?? ""} />
      </Field>
      <Field label="Country" htmlFor="billingCountry" hint="Two-letter code, e.g. US">
        <Input id="billingCountry" name="billingCountry" maxLength={2} defaultValue={v.billingCountry ?? ""} className="uppercase" />
      </Field>
      <Field label="Tax reference" htmlFor="taxReference">
        <Input id="taxReference" name="taxReference" maxLength={100} defaultValue={v.taxReference ?? ""} className="font-mono" />
      </Field>
      {withAliases && (
        <Field label="Other names on invoices" htmlFor="aliases" hint="Comma-separated. Helps match uploaded invoices to this vendor." className="sm:col-span-2">
          <Input id="aliases" name="aliases" maxLength={1000} placeholder="AWS, Amazon Web Services EMEA" />
        </Field>
      )}
      <Field label="Notes" htmlFor="notes" className="sm:col-span-2">
        <Textarea id="notes" name="notes" maxLength={4000} defaultValue={v.notes ?? ""} />
      </Field>
    </div>
  );
}
