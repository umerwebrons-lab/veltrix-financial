"use client";
import { useState } from "react";
import { ButtonLink, Field, Input, Select, Textarea } from "@/components/ui/primitives";
import { ActionForm } from "@/components/forms/ActionForm";
import { parseAmount } from "@/lib/money";
import type { ActionState } from "@/server/actions/runtime";
import { AllocationRows, type AllocatableInvoice } from "./AllocationPicker";

const METHODS = [["bank_transfer", "Bank transfer"], ["wire", "Wire"], ["ach", "ACH"], ["credit_card", "Credit card"], ["debit_card", "Debit card"],
  ["direct_debit", "Direct debit"], ["check", "Cheque"], ["other", "Other"]] as const;

export function PaymentForm({ action, vendors, currencies, invoices, today, preset, idempotencyKey }: {
  action: (s: ActionState, f: FormData) => Promise<ActionState>;
  vendors: { id: string; name: string; defaultCurrency: string }[];
  currencies: { code: string; name: string }[];
  invoices: AllocatableInvoice[];
  today: string;
  preset: { vendorId?: string; invoiceId?: string; currency: string };
  idempotencyKey: string;
}) {
  const [vendorId, setVendorId] = useState(preset.vendorId ?? "");
  const [currency, setCurrency] = useState(preset.currency);
  const [amount, setAmount] = useState("");
  const available = amount ? parseAmount(amount, currency) : null;

  return (
    <ActionForm action={action} submitLabel="Record payment" pendingLabel="Recording…" className="gap-6"
      footer={<ButtonLink href="/payments" variant="ghost">Cancel</ButtonLink>}>
      <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Paid to" htmlFor="vendorId" className="lg:col-span-2">
          <Select id="vendorId" name="vendorId" required value={vendorId} onChange={(e) => {
            setVendorId(e.target.value);
            const v = vendors.find((x) => x.id === e.target.value);
            if (v) setCurrency(v.defaultCurrency);
          }}>
            <option value="">Choose a vendor</option>
            {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </Select>
        </Field>
        <Field label="Payment date" htmlFor="paymentDate"><Input id="paymentDate" name="paymentDate" type="date" required defaultValue={today} max={today} /></Field>
        <Field label="Amount" htmlFor="amount">
          <Input id="amount" name="amount" required inputMode="decimal" className="num" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" />
        </Field>
        <Field label="Currency" htmlFor="currency">
          <Select id="currency" name="currency" value={currency} onChange={(e) => setCurrency(e.target.value)}>
            {currencies.map((c) => <option key={c.code} value={c.code}>{c.code} ({c.name})</option>)}
          </Select>
        </Field>
        <Field label="Method" htmlFor="method">
          <Select id="method" name="method" defaultValue="bank_transfer">{METHODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>
        </Field>
        <Field label="Reference" htmlFor="reference" hint="Bank or card transaction reference.">
          <Input id="reference" name="reference" maxLength={200} className="font-mono" autoComplete="off" />
        </Field>
        <Field label="Paid from" htmlFor="accountNickname" hint="A nickname only, e.g. “Ops card”. Never enter card or account numbers.">
          <Input id="accountNickname" name="accountNickname" maxLength={80} autoComplete="off" />
        </Field>
      </div>

      {vendorId && (
        <fieldset>
          <legend className="mb-1 text-[15px] font-bold">Apply to invoices</legend>
          <p className="mb-3 text-[13px] text-muted">Optional. Amounts are reserved now and reduce balances only once the payment is verified.</p>
          <AllocationRows key={`${vendorId}:${currency}`} invoices={invoices.filter((i) => i.vendorId === vendorId)} currency={currency}
            available={available} preselect={preset.invoiceId} />
        </fieldset>
      )}

      <Field label="Notes" htmlFor="notes"><Textarea id="notes" name="notes" maxLength={4000} /></Field>
      <p className="-mt-2 text-[12.5px] text-muted">New payments are <span className="font-medium text-warning-ink">pending</span> until someone else checks them against the bank or card statement and verifies them.</p>
    </ActionForm>
  );
}
