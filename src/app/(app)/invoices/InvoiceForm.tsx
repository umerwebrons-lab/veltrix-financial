"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { Plus, X } from "lucide-react";
import { Button, ButtonLink, Field, Input, Select, Textarea } from "@/components/ui/primitives";
import { ActionForm } from "@/components/forms/ActionForm";
import { formatMoney, minorUnits, parseAmount, roundMoney, toDecimal, Decimal } from "@/lib/money";
import type { ActionState } from "@/server/actions/runtime";

type Line = { key: number; description: string; quantity: string; unitAmount: string };
type Initial = {
  vendorId?: string; subscriptionId?: string | null; categoryId?: string | null; invoiceNumber?: string; invoiceDate?: string;
  dueDate?: string | null; periodStart?: string | null; periodEnd?: string | null; currency?: string; discountAmount?: string; taxAmount?: string;
  notes?: string | null; lines?: { description: string; quantity: string; unitAmount: string }[];
};

let nextKey = 1;
const blank = (): Line => ({ key: nextKey++, description: "", quantity: "1", unitAmount: "" });
const trimZeros = (v: string) => (v.includes(".") ? v.replace(/0+$/, "").replace(/\.$/, "") : v);

/** Signed amount parse for preview only; the server re-validates everything. */
function signed(raw: string, currency: string): Decimal | null {
  const t = raw.trim().replace(/,/g, "");
  if (!t) return null;
  const neg = t.startsWith("-");
  const d = parseAmount(neg ? t.slice(1) : t, currency);
  return d ? (neg ? d.neg() : d) : null;
}

/** Extras for reviewing an uploaded document. Empty values stay empty (no "today" or default-currency fallback). */
export type ReviewInfo = {
  /** Why a field needs checking, keyed by input name. */
  warnings: Record<string, string>;
  /** Total as printed on the document, compared with the form's total. */
  documentTotal: string | null;
  currencyRead: boolean;
};

export function InvoiceForm({ action, submitLabel, initial = {}, vendors, subscriptions, categories, currencies, today, cancelHref, review }: {
  action: (s: ActionState, f: FormData) => Promise<ActionState>;
  submitLabel: string;
  initial?: Initial;
  vendors: { id: string; name: string; defaultCurrency: string; defaultCategoryId: string | null }[];
  subscriptions: { id: string; name: string; vendorId: string }[];
  categories: { id: string; name: string }[];
  currencies: { code: string; name: string }[];
  today: string;
  cancelHref: string;
  review?: ReviewInfo;
}) {
  const [vendorId, setVendorId] = useState(initial.vendorId ?? "");
  const vendor = vendors.find((v) => v.id === vendorId);
  const [currency, setCurrency] = useState(initial.currency ?? (review ? "" : vendor?.defaultCurrency ?? currencies[0]?.code ?? "USD"));
  const [categoryId, setCategoryId] = useState(initial.categoryId ?? vendor?.defaultCategoryId ?? "");
  const [lines, setLines] = useState<Line[]>(() =>
    initial.lines?.length ? initial.lines.map((l) => ({ key: nextKey++, description: l.description, quantity: trimZeros(l.quantity), unitAmount: trimZeros(l.unitAmount) })) : [blank()]);
  const [discount, setDiscount] = useState(initial.discountAmount && toDecimal(initial.discountAmount).gt(0) ? trimZeros(initial.discountAmount) : "");
  const [tax, setTax] = useState(initial.taxAmount && toDecimal(initial.taxAmount).gt(0) ? trimZeros(initial.taxAmount) : "");

  const subs = subscriptions.filter((s) => s.vendorId === vendorId);

  const totals = useMemo(() => {
    const computed = lines.map((l) => {
      const q = /^\d{1,10}(\.\d{1,4})?$/.test(l.quantity.trim()) ? toDecimal(l.quantity.trim()) : null;
      const u = signed(l.unitAmount, currency);
      if (!q || !u) return { total: null, bad: !!(l.unitAmount || l.description) };
      return { total: roundMoney(u.mul(q), currency), bad: false };
    });
    const lineTotals = computed.map((c) => c.total);
    const subtotal = lineTotals.reduce<Decimal>((a, t) => a.plus(t ?? 0), new Decimal(0));
    const d = discount ? parseAmount(discount, currency) : new Decimal(0);
    const t = tax ? parseAmount(tax, currency) : new Decimal(0);
    const ok = !computed.some((c) => c.bad) && !!d && !!t;
    return { lineTotals, subtotal, total: subtotal.minus(d ?? 0).plus(t ?? 0), ok };
  }, [lines, discount, tax, currency]);

  const fmt = (d: Decimal) => (currency ? formatMoney(d.toFixed(minorUnits(currency)), currency) : d.toFixed(2));
  const w = review?.warnings ?? {};
  const warnClass = (k: string) => (w[k] ? "border-warning-ink/50 bg-warning-soft/40" : undefined);
  const describedBy = (k: string) => (w[k] ? `${k}-warning` : undefined);
  const totalDiffers = !!review?.documentTotal && !totals.total.eq(toDecimal(review.documentTotal));
  const update = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  return (
    <ActionForm action={action} submitLabel={submitLabel} pendingLabel="Saving…" className="gap-6"
      footer={<ButtonLink href={cancelHref} variant="ghost">Cancel</ButtonLink>}
      extra={(s) => typeof s?.data?.duplicateOf === "string"
        ? <p className="-mt-2 text-[13px]"><Link className="font-medium text-primary underline-offset-2 hover:underline" href={`/invoices/${s.data.duplicateOf}`}>Open the existing invoice</Link></p>
        : null}>
      <input type="hidden" name="lines" value={JSON.stringify(lines.map(({ description, quantity, unitAmount }) => ({ description, quantity, unitAmount })))} />

      <div className={`grid gap-4 sm:grid-cols-2 ${review ? "" : "lg:grid-cols-3"}`}>
        <Field label="Vendor" htmlFor="vendorId" className={review ? "sm:col-span-2" : "lg:col-span-2"} warning={w.vendorId}>
          <Select className={warnClass("vendorId")} aria-describedby={describedBy("vendorId")} id="vendorId" name="vendorId" required value={vendorId} onChange={(e) => {
            const v = vendors.find((x) => x.id === e.target.value);
            setVendorId(e.target.value);
            if (v) { if (!review?.currencyRead) setCurrency(v.defaultCurrency); if (!categoryId && v.defaultCategoryId) setCategoryId(v.defaultCategoryId); }
          }}>
            <option value="">Choose a vendor</option>
            {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </Select>
        </Field>
        <Field label="Invoice number" htmlFor="invoiceNumber" hint="Exactly as printed on the invoice." warning={w.invoiceNumber}>
          <Input id="invoiceNumber" name="invoiceNumber" required maxLength={100} defaultValue={initial.invoiceNumber} className={`font-mono ${warnClass("invoiceNumber") ?? ""}`} aria-describedby={describedBy("invoiceNumber")} autoComplete="off" />
        </Field>
        <Field label="Invoice date" htmlFor="invoiceDate" warning={w.invoiceDate}>
          <Input id="invoiceDate" name="invoiceDate" type="date" required defaultValue={initial.invoiceDate ?? (review ? "" : today)} className={warnClass("invoiceDate")} aria-describedby={describedBy("invoiceDate")} />
        </Field>
        <Field label="Due date" htmlFor="dueDate" warning={w.dueDate}>
          <Input id="dueDate" name="dueDate" type="date" defaultValue={initial.dueDate ?? ""} />
        </Field>
        <Field label="Currency" htmlFor="currency" warning={w.currency}>
          <Select id="currency" name="currency" required className={warnClass("currency")} aria-describedby={describedBy("currency")} value={currency} onChange={(e) => setCurrency(e.target.value)}>
            {review && <option value="">Choose the currency</option>}
            {currencies.map((c) => <option key={c.code} value={c.code}>{c.code} ({c.name})</option>)}
          </Select>
        </Field>
        <Field label="Subscription" htmlFor="subscriptionId" hint={vendorId && subs.length === 0 ? "This vendor has no subscriptions." : undefined}>
          <Select id="subscriptionId" name="subscriptionId" defaultValue={initial.subscriptionId ?? ""} key={vendorId} disabled={!vendorId}>
            <option value="">Not linked</option>
            {subs.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
        </Field>
        <Field label="Category" htmlFor="categoryId">
          <Select id="categoryId" name="categoryId" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="">None</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
        <div className={`grid grid-cols-2 gap-2 ${review ? "gap-x-4 sm:col-span-2" : ""}`}>
          <Field label="Service from" htmlFor="periodStart"><Input id="periodStart" name="periodStart" type="date" defaultValue={initial.periodStart ?? ""} /></Field>
          <Field label="to" htmlFor="periodEnd"><Input id="periodEnd" name="periodEnd" type="date" defaultValue={initial.periodEnd ?? ""} /></Field>
        </div>
      </div>

      <div className="overflow-x-auto rounded-[var(--radius-panel)] border border-line">
        <table className="w-full min-w-[560px] border-collapse text-[13.5px]">
          <thead>
            <tr className="bg-canvas text-[12.5px] text-muted">
              <th scope="col" className="px-3 py-2 text-left font-medium">Description</th>
              <th scope="col" className={`${review ? "w-18" : "w-24"} px-3 py-2 text-right font-medium`}>Qty</th>
              <th scope="col" className={`${review ? "w-28" : "w-36"} px-3 py-2 text-right font-medium`}>Unit price</th>
              <th scope="col" className={`${review ? "w-28" : "w-36"} px-3 py-2 text-right font-medium`}>Amount</th>
              <th scope="col" className="w-10"><span className="sr-only">Remove</span></th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={l.key} className="border-t border-line-soft">
                <td className="px-2 py-1.5"><Input aria-label={`Line ${i + 1} description`} value={l.description} maxLength={500} required onChange={(e) => update(l.key, { description: e.target.value })} /></td>
                <td className="px-2 py-1.5"><Input aria-label={`Line ${i + 1} quantity`} value={l.quantity} inputMode="decimal" className="num text-right" required onChange={(e) => update(l.key, { quantity: e.target.value })} /></td>
                <td className="px-2 py-1.5"><Input aria-label={`Line ${i + 1} unit price`} value={l.unitAmount} inputMode="decimal" className="num text-right" required placeholder="0.00" onChange={(e) => update(l.key, { unitAmount: e.target.value })} /></td>
                <td className="num px-3 py-1.5 text-right text-ink-2">{totals.lineTotals[i] ? fmt(totals.lineTotals[i]!) : <span className="text-faint">—</span>}</td>
                <td className="px-1 py-1.5 text-center">
                  {lines.length > 1 && (
                    <button type="button" aria-label={`Remove line ${i + 1}`} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
                      className="rounded p-1 text-faint hover:bg-wash hover:text-danger-ink"><X className="size-4" /></button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="flex flex-wrap items-start justify-between gap-4 border-t border-line-soft bg-canvas/60 px-3 py-3">
          <Button type="button" variant="ghost" onClick={() => setLines((ls) => [...ls, blank()])} disabled={lines.length >= 500}><Plus className="size-4" />Add line</Button>
          <dl className="grid w-full max-w-xs grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1.5 text-[13.5px]">
            <dt className="text-muted">Subtotal</dt><dd className="num text-right">{fmt(totals.subtotal)}</dd>
            <dt><label htmlFor="discountAmount" className="text-muted">Discount</label></dt>
            <dd><Input id="discountAmount" name="discountAmount" value={discount} onChange={(e) => setDiscount(e.target.value)} inputMode="decimal" placeholder="0.00" className="num h-8 w-32 text-right" /></dd>
            <dt><label htmlFor="taxAmount" className="text-muted">Tax</label></dt>
            <dd><Input id="taxAmount" name="taxAmount" value={tax} onChange={(e) => setTax(e.target.value)} inputMode="decimal" placeholder="0.00" className="num h-8 w-32 text-right" /></dd>
            <dt className="border-t border-line pt-2 font-semibold">Total</dt>
            <dd className={`num border-t border-line pt-2 text-right font-display text-[17px] font-extrabold ${totals.total.lt(0) ? "text-danger-ink" : ""}`}>{fmt(totals.total)}</dd>
            {review?.documentTotal && (
              <>
                <dt className={totalDiffers ? "font-medium text-warning-ink" : "text-muted"}>Total on document</dt>
                <dd className={`num text-right ${totalDiffers ? "font-medium text-warning-ink" : "text-muted"}`}>{fmt(toDecimal(review.documentTotal))}</dd>
              </>
            )}
          </dl>
        </div>
      </div>
      {totalDiffers && <p className="-mt-3 text-[12.5px] text-warning-ink">The form&apos;s total doesn&apos;t match the total read from the document. Check the lines, discount and tax.</p>}
      {w.totalAmount && <p className="-mt-3 text-[12.5px] text-warning-ink">{w.totalAmount}</p>}
      {w.taxAmount && <p className="-mt-3 text-[12.5px] text-warning-ink">{w.taxAmount}</p>}
      {!totals.ok && currency && <p className="-mt-3 text-[12.5px] text-warning-ink">Some amounts aren&apos;t valid for {currency} yet ({minorUnits(currency)} decimal places).</p>}

      <Field label="Notes" htmlFor="notes"><Textarea id="notes" name="notes" maxLength={4000} defaultValue={initial.notes ?? ""} /></Field>
      <p className="-mt-2 text-[12.5px] text-muted">Saved as a draft. Drafts don&apos;t count as money owed until someone with approval rights approves them.</p>
    </ActionForm>
  );
}
