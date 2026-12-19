import { Field, Input, Select } from "@/components/ui/primitives";
import { METHOD_LABEL } from "@/lib/format";

/** When and how an invoice was paid. Field names are read by paidDetails() on the server. */
export function PaidFields({ today, on, onChange, method, account, dateHint }: {
  today: string;
  on?: string | null;
  /** Makes the date controlled (client forms only). */
  onChange?: (date: string) => void;
  method?: string | null;
  account?: string | null;
  dateHint?: string;
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Paid on" htmlFor="paidOn" hint={dateHint}>
        <Input id="paidOn" name="paidOn" type="date" required max={today} {...(onChange ? { value: on ?? "", onChange: (e) => onChange(e.target.value) } : { defaultValue: on ?? "" })} />
      </Field>
      <Field label="How it was paid" htmlFor="paidMethod">
        <Select id="paidMethod" name="paidMethod" required defaultValue={method ?? ""}>
          <option value="">Choose one</option>
          {Object.entries(METHOD_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </Select>
      </Field>
      <Field label="Paid from" htmlFor="paidAccount" hint="A nickname or the last 4 digits. Never a full card or account number." className="sm:col-span-2">
        <Input id="paidAccount" name="paidAccount" maxLength={80} defaultValue={account ?? ""} autoComplete="off" />
      </Field>
    </div>
  );
}
