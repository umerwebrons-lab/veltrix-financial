import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { can, requirePageSession } from "@/lib/auth/guard";
import { formatDate, todayInTz } from "@/lib/dates";
import { formatMoney, minorUnits, toDecimal } from "@/lib/money";
import { periodLabel } from "@/lib/periods";
import { isUuid } from "@/lib/security/validation";
import { getBudget } from "@/server/queries/budgets";
import { listMemberOptions } from "@/server/queries/catalog";
import { loadNames } from "@/server/queries/reports";
import { changeBudgetLimitAction, setBudgetArchivedAction, updateBudgetAction } from "@/server/actions/analytics";
import { ActionForm, ConfirmAction } from "@/components/forms/ActionForm";
import { Options } from "@/components/forms/options";
import { ColumnChart } from "@/components/charts/ColumnChart";
import { EmptyState, Field, Input, PageHeader, Panel, PanelHeader, Select } from "@/components/ui/primitives";
import { Money } from "@/components/ui/money";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { Entries } from "../../reports/parts";
import { BudgetBar, EVERY, HealthBadge, scopeText } from "../parts";

export const metadata: Metadata = { title: "Budget" };

export default async function BudgetPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePageSession("budget:read");
  const { id } = await params;
  const today = todayInTz(s.timezone);
  const b = isUuid(id) ? await getBudget(s, id, today) : null;
  if (!b) notFound();
  const canWrite = can(s, "budget:write"), stopped = !!b.budget.archivedAt, c = b.budget.currencyCode;
  const [names, members] = await Promise.all([loadNames(s.organizationId), canWrite ? listMemberOptions(s.organizationId) : []]);
  const left = toDecimal(b.left);
  const lines = [["Paid", "bg-success", b.spent], ["Owed", "bg-primary", b.owed], ["Expected before it ends", "hatch-forecast", b.expected]] as const;

  return (
    <>
      <PageHeader title={b.budget.name} description={`${scopeText(b.budget, names)}. ${EVERY[b.budget.periodType]} from ${formatDate(b.budget.periodStart)}${b.owner ? `, ${b.owner} is responsible` : ""}.`} actions={<HealthBadge b={b} />} />
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex min-w-0 flex-col gap-6">
          <Panel className="p-5">
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <h2 className="text-[15px] font-bold">{periodLabel(b.period)}</h2>
              <p className="text-[13px] text-muted">Limit <Money amount={b.limit} currency={c} className="font-medium text-ink" /></p>
            </div>
            <BudgetBar b={b} className="mt-4" />
            <dl className="mt-4 grid gap-x-8 gap-y-2 text-[13.5px] sm:grid-cols-2">
              {lines.map(([label, fill, v]) => <div key={label} className="flex items-center justify-between gap-3"><dt className="flex items-center gap-2 text-ink-2"><span aria-hidden className={`size-2.5 rounded-[2px] ${fill}`} />{label}</dt><dd><Money amount={v} currency={c} /></dd></div>)}
              <div className="flex items-center justify-between gap-3 font-semibold"><dt>{left.lt(0) ? "Over by" : "Left after that"}</dt><dd className={left.lt(0) ? "text-danger-ink" : undefined}><Money amount={left.abs().toString()} currency={c} /></dd></div>
            </dl>
            {b.gaps.length > 0 && <p className="mt-3 text-[13px] text-warning-ink">Not counted, because no exchange rate is recorded: {b.gaps.map((g) => formatMoney(g.amount, g.currency)).join(" + ")}.</p>}
          </Panel>

          {b.history.length > 1 && (
            <Panel>
              <PanelHeader title="Paid per period" description="The dashed line is the limit each period had." />
              <div className="p-5">
                <ColumnChart currency={c} tone="paid" label="Paid per period" points={b.history.map((h) => ({
                  key: h.period.start, short: b.budget.periodType === "annual" ? h.period.start.slice(0, 4) : formatDate(h.period.start, { month: "short" }), long: periodLabel(h.period), amount: h.spent, limit: h.limit, note: h.over ? "Over the limit" : undefined,
                }))} />
              </div>
              <Table>
                <thead><tr><Th>Period</Th><Th align="right">Limit</Th><Th align="right">Paid</Th><Th align="right">Left</Th></tr></thead>
                <tbody>{[...b.history].reverse().map((h) => {
                  const rest = toDecimal(h.limit).minus(toDecimal(h.spent));
                  return (
                    <Tr key={h.period.start}>
                      <Td>{periodLabel(h.period)}{h.current && <span className="text-muted">, so far</span>}</Td>
                      <Td align="right" className="text-ink-2"><Money amount={h.limit} currency={c} /></Td>
                      <Td align="right"><Money amount={h.spent} currency={c} /></Td>
                      <Td align="right" className={rest.lt(0) ? "text-danger-ink" : undefined}>{rest.lt(0) ? <><Money amount={rest.abs().toString()} currency={c} /> over</> : <Money amount={rest.toString()} currency={c} />}</Td>
                    </Tr>
                  );
                })}</tbody>
              </Table>
            </Panel>
          )}

          <Panel>
            <PanelHeader title="Payments in this period" />
            {b.entries.length === 0 ? <EmptyState title="Nothing paid yet" body="Verified payments that belong to this budget appear here." /> : <Entries entries={b.entries} names={names} base={c} newestFirst={false} />}
          </Panel>
        </div>

        {canWrite && (
          <aside className="flex flex-col gap-6">
            {!stopped && (
              <Panel>
                <PanelHeader title="Change the limit" description="Earlier periods keep the limit they had." />
                <div className="p-5">
                  {b.nextChange && <p className="mb-4 text-[13px] text-muted">From {formatDate(b.nextChange.effectiveFrom)} the limit is <Money amount={b.nextChange.amount} currency={c} className="font-medium text-ink" />. Saving a new one replaces that.</p>}
                  <ActionForm key={`${b.limit}${b.nextChange?.amount}`} action={changeBudgetLimitAction.bind(null, b.budget.id)} submitLabel="Change limit">
                    <Field label={`New limit (${c})`} htmlFor="amount"><Input id="amount" name="amount" required inputMode="decimal" className="num" defaultValue={toDecimal(b.limit).toFixed(minorUnits(c))} /></Field>
                    <Field label="Starting" htmlFor="from"><Select id="from" name="from" defaultValue="current"><option value="current">With {b.running ? "the current" : "the first"} period</option><option value="next">With the period after it</option></Select></Field>
                  </ActionForm>
                </div>
              </Panel>
            )}
            <Panel>
              <PanelHeader title="Details" />
              <div className="p-5">
                <ActionForm action={updateBudgetAction.bind(null, b.budget.id)} submitLabel="Save details" variant="secondary">
                  <Field label="Budget name" htmlFor="name"><Input id="name" name="name" required maxLength={120} defaultValue={b.budget.name} /></Field>
                  <Field label="Responsible person" htmlFor="ownerId"><Select id="ownerId" name="ownerId" defaultValue={b.budget.ownerId ?? ""}><Options items={members} placeholder="No one in particular" /></Select></Field>
                </ActionForm>
              </div>
              <div className="border-t border-line-soft p-5">
                {stopped
                  ? <ConfirmAction action={setBudgetArchivedAction.bind(null, b.budget.id, false)} label="Start again" title="Start this budget again?" body="It continues with the limit it had." />
                  : <ConfirmAction action={setBudgetArchivedAction.bind(null, b.budget.id, true)} label="Stop budget" title="Stop this budget?" body="It ends with the current period. Its history stays, and you can start it again." />}
              </div>
            </Panel>
          </aside>
        )}
      </div>
    </>
  );
}
