import type { Metadata } from "next";
import Link from "next/link";
import { Trash2 } from "lucide-react";
import { can, requirePageSession } from "@/lib/auth/guard";
import { formatDate, todayInTz } from "@/lib/dates";
import { toDecimal } from "@/lib/money";
import { listCurrencies } from "@/server/queries/catalog";
import { listRates, missingRates } from "@/server/queries/reports";
import { deleteRateAction, saveRateAction } from "@/server/actions/analytics";
import { ActionForm } from "@/components/forms/ActionForm";
import { DialogAction } from "@/components/forms/DialogAction";
import { CurrencyOptions } from "@/components/forms/options";
import { EmptyState, Field, Input, PageHeader, Panel, PanelHeader, Select } from "@/components/ui/primitives";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { ReportNav } from "../parts";

export const metadata: Metadata = { title: "Exchange rates" };

export default async function RatesPage({ searchParams }: { searchParams: Promise<{ currency?: string; date?: string }> }) {
  const s = await requirePageSession("report:read");
  const sp = await searchParams;
  const today = todayInTz(s.timezone), base = s.baseCurrency;
  const [rates, missing, currencies] = await Promise.all([listRates(s.organizationId), missingRates(s, today), listCurrencies()]);
  const canWrite = can(s, "budget:write");
  const options = currencies.filter((c) => c.code !== base);
  const currency = options.some((c) => c.code === sp.currency) ? sp.currency! : missing[0]?.currency ?? "";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(sp.date ?? "") ? sp.date! : missing[0]?.since ?? today;

  return (
    <>
      <PageHeader title="Reports" description={`Reports and budgets are in ${base}. Other currencies are converted with the rate that applied on the day.`} />
      <ReportNav current="rates" />
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <Panel className="order-2 min-w-0 xl:order-1">
          {missing.length > 0 && (
            <div className="border-b border-warning/25 bg-warning-soft px-5 py-3 text-[13px] text-warning-ink">
              <p className="font-medium">Rates still needed</p>
              <ul className="mt-0.5">{missing.map((m) => (
                <li key={m.currency}>{m.currency} has been used since {formatDate(m.since)}, {m.firstRate ? `but its first rate is from ${formatDate(m.firstRate)}` : "but has no rate"}. {canWrite && <Link href={`/reports/rates?currency=${m.currency}&date=${m.since}`} className="font-medium underline">Fill in the form</Link>}</li>
              ))}</ul>
            </div>
          )}
          {rates.length === 0 ? <EmptyState title="No exchange rates" body={`You only need them when something is billed or paid in a currency other than ${base}.`} /> : (
            <Table>
              <thead><tr><Th className="hidden sm:table-cell">Currency</Th><Th>Applies from</Th><Th align="right">Rate</Th><Th className="hidden sm:table-cell">Added by</Th>{canWrite && <Th align="right"><span className="sr-only">Actions</span></Th>}</tr></thead>
              <tbody>{rates.map((r) => (
                <Tr key={r.id}>
                  <Td className="hidden font-medium sm:table-cell">{r.currency}</Td>
                  <Td className="whitespace-nowrap text-ink-2">{formatDate(r.date)}</Td>
                  <Td align="right" className="whitespace-nowrap">1 {r.currency} = {toDecimal(r.rate).toString()} {base}</Td>
                  <Td className="hidden text-muted sm:table-cell">{r.by ?? "—"}</Td>
                  {canWrite && <Td align="right"><DialogAction action={deleteRateAction.bind(null, r.id)} danger confirmLabel="Delete rate" pendingLabel="Deleting…" trigger={<Trash2 size={16} />} triggerLabel={`Delete ${r.currency} rate from ${formatDate(r.date)}`} triggerClassName="hover:text-danger-ink"
                    title={`Delete the ${r.currency} rate from ${formatDate(r.date)}?`} body="Amounts converted with it will use the rate before it. If there is none, reports list them as not converted." /></Td>}
                </Tr>
              ))}</tbody>
            </Table>
          )}
        </Panel>
        {canWrite && (
          <Panel className="order-1 xl:order-2">
            <PanelHeader title="Add a rate" description="It applies from its date until the next one you add." />
            <div className="p-5">
              <ActionForm key={`${currency}${date}`} action={saveRateAction} submitLabel="Save rate">
                <Field label="Currency" htmlFor="currency"><Select id="currency" name="currency" required defaultValue={currency}><option value="">Choose</option><CurrencyOptions items={options} /></Select></Field>
                <Field label={`1 unit in ${base}`} htmlFor="rate" hint="Use the rate from your bank or card statement, or a published one such as the ECB's."><Input id="rate" name="rate" required inputMode="decimal" className="num" placeholder="1.0850" autoComplete="off" /></Field>
                <Field label="Applies from" htmlFor="date" hint="Saving the same currency and date again corrects that rate."><Input id="date" name="date" type="date" required max={today} defaultValue={date} /></Field>
              </ActionForm>
            </div>
          </Panel>
        )}
      </div>
    </>
  );
}
