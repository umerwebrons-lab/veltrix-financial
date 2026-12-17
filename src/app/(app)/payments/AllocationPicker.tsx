"use client";
import { useMemo, useState } from "react";
import { Button, Input, Mono } from "@/components/ui/primitives";
import { formatMoney, minorUnits, parseAmount, toDecimal, Decimal } from "@/lib/money";
import { formatDate } from "@/lib/dates";

export type AllocatableInvoice = { id: string; vendorId: string; invoiceNumber: string; dueDate: string | null; currency: string; balance: string; pending: string };

/** Per-invoice allocation inputs named `alloc:<invoiceId>`. Headroom excludes amounts reserved by other pending payments. */
export function AllocationRows({ invoices, currency, available, preselect }: {
  invoices: AllocatableInvoice[]; currency: string; available: Decimal | null; preselect?: string;
}) {
  const [values, setValues] = useState<Record<string, string>>(() => {
    const inv = invoices.find((i) => i.id === preselect);
    return inv ? { [inv.id]: Decimal.max(toDecimal(inv.balance).minus(inv.pending), 0).toFixed(minorUnits(currency)) } : {};
  });
  const rows = invoices.filter((i) => i.currency === currency);
  const allocated = useMemo(() => Object.entries(values).reduce((t, [id, v]) => {
    if (!rows.some((r) => r.id === id)) return t;
    const d = v ? parseAmount(v, currency) : null;
    return d ? t.plus(d) : t;
  }, new Decimal(0)), [values, rows, currency]);
  const fmt = (d: Decimal | string) => formatMoney(toDecimal(d).toFixed(minorUnits(currency)), currency);

  if (rows.length === 0) {
    return <p className="rounded-[var(--radius-control)] bg-wash px-3 py-3 text-[13px] text-muted">No approved {currency} invoices with a balance for this vendor. You can record the payment now and allocate it later.</p>;
  }
  const over = available && allocated.gt(available);
  return (
    <div className="overflow-x-auto rounded-[var(--radius-panel)] border border-line">
      <table className="w-full min-w-[520px] border-collapse text-[13.5px]">
        <thead><tr className="bg-canvas text-[12.5px] text-muted">
          <th scope="col" className="px-3 py-2 text-left font-medium">Invoice</th>
          <th scope="col" className="px-3 py-2 text-left font-medium">Due</th>
          <th scope="col" className="px-3 py-2 text-right font-medium">Can take</th>
          <th scope="col" className="w-40 px-3 py-2 text-right font-medium">Apply</th>
        </tr></thead>
        <tbody>
          {rows.map((r) => {
            const room = Decimal.max(toDecimal(r.balance).minus(r.pending), 0);
            return (
              <tr key={r.id} className="border-t border-line-soft">
                <td className="px-3 py-2"><Mono className="text-ink">{r.invoiceNumber}</Mono></td>
                <td className="px-3 py-2 text-ink-2">{formatDate(r.dueDate)}</td>
                <td className="num px-3 py-2 text-right text-ink-2">
                  {fmt(room)}
                  {toDecimal(r.pending).gt(0) && <p className="text-[11.5px] text-warning-ink">{fmt(r.pending)} pending elsewhere</p>}
                </td>
                <td className="px-2 py-1.5">
                  <div className="flex items-center gap-1">
                    <Input name={`alloc:${r.id}`} aria-label={`Amount to apply to ${r.invoiceNumber}`} inputMode="decimal" placeholder="0.00"
                      className="num h-8 text-right" value={values[r.id] ?? ""} onChange={(e) => setValues((v) => ({ ...v, [r.id]: e.target.value }))} />
                    <Button type="button" variant="ghost" className="h-8 px-2 text-[12px]" disabled={room.lte(0)}
                      onClick={() => setValues((v) => ({ ...v, [r.id]: room.toFixed(minorUnits(currency)) }))}>Full</Button>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="flex justify-end gap-6 border-t border-line-soft bg-canvas/60 px-3 py-2 text-[13px]">
        <span className="text-muted">Applied <span className="num font-medium text-ink">{fmt(allocated)}</span></span>
        {available && <span className={over ? "font-medium text-danger-ink" : "text-muted"}>Unallocated <span className="num font-medium">{fmt(available.minus(allocated))}</span></span>}
      </div>
    </div>
  );
}
