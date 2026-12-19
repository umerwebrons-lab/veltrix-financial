import type { Metadata } from "next";
import Link from "next/link";
import { can, requirePageSession } from "@/lib/auth/guard";
import { todayInTz } from "@/lib/dates";
import { formatMoney, toDecimal } from "@/lib/money";
import { periodLabel } from "@/lib/periods";
import { listBudgets } from "@/server/queries/budgets";
import { loadNames } from "@/server/queries/reports";
import { ButtonLink, EmptyState, PageHeader, Panel } from "@/components/ui/primitives";
import { FilterTabs } from "@/components/ui/filters";
import { Money } from "@/components/ui/money";
import { ExportLinks } from "../reports/parts";
import { BudgetBar, HealthBadge, scopeText } from "./parts";

export const metadata: Metadata = { title: "Budgets" };

export default async function BudgetsPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const s = await requirePageSession("budget:read");
  const stopped = (await searchParams).view === "stopped";
  const [list, names] = await Promise.all([listBudgets(s, todayInTz(s.timezone), { stopped }), loadNames(s.organizationId)]);
  const add = can(s, "budget:write") && <ButtonLink href="/budgets/new">Add budget</ButtonLink>;

  return (
    <>
      <PageHeader title="Budgets" description="What you've paid, owe and expect to pay in each period, against the limit you set."
        actions={<>{can(s, "report:export") && list.length > 0 && !stopped && <ExportLinks report="budgets" params={{}} />}{add}</>} />
      <Panel>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line-soft px-5 py-3">
          <FilterTabs base="/budgets" param="view" current={stopped ? "stopped" : "running"} items={[{ key: "running", label: "Running" }, { key: "stopped", label: "Stopped" }]} />
          {list.length > 0 && (
            <p className="flex items-center gap-4 text-[12.5px] text-muted">
              <span className="flex items-center gap-1.5"><span aria-hidden className="size-2.5 rounded-[2px] bg-success" />Paid</span>
              <span className="flex items-center gap-1.5"><span aria-hidden className="size-2.5 rounded-[2px] bg-primary" />Owed</span>
              <span className="flex items-center gap-1.5"><span aria-hidden className="hatch-forecast size-2.5 rounded-[2px]" />Expected</span>
            </p>
          )}
        </div>
        {list.length === 0 ? (
          stopped ? <EmptyState title="No stopped budgets" body="Budgets you stop stay here with their history." />
            : <EmptyState title="No budgets yet" body="Set a limit for the whole organization, a department, a category, a vendor or one subscription. It repeats every period." action={add || undefined} />
        ) : (
          <ul className="divide-y divide-line-soft">
            {list.map((b) => {
              const left = toDecimal(b.left), c = b.budget.currencyCode;
              return (
                <li key={b.budget.id} className="grid gap-x-8 gap-y-3 px-5 py-4 md:grid-cols-[minmax(0,15rem)_1fr_auto] md:items-center">
                  <div className="min-w-0">
                    <Link href={`/budgets/${b.budget.id}`} className="font-medium break-words hover:text-primary">{b.budget.name}</Link>
                    <p className="text-[12.5px] text-muted">{scopeText(b.budget, names)}</p>
                    <p className="text-[12.5px] text-muted">{periodLabel(b.period)}</p>
                  </div>
                  <div>
                    <BudgetBar b={b} />
                    <p className="mt-2 flex flex-wrap justify-between gap-x-4 text-[12.5px] text-muted">
                      <span><Money amount={b.spent} currency={c} className="font-medium text-ink" /> paid of <Money amount={b.limit} currency={c} /></span>
                      {b.running && <span className={left.lt(0) ? "text-danger-ink" : undefined}>{left.lt(0) ? <><Money amount={left.abs().toString()} currency={c} /> over, with what&apos;s owed and expected</> : <><Money amount={b.left} currency={c} /> left after what&apos;s owed and expected</>}</span>}
                    </p>
                    {b.gaps.length > 0 && <p className="mt-1 text-[12.5px] text-warning-ink">Not counted, because no exchange rate is recorded: {b.gaps.map((g) => formatMoney(g.amount, g.currency)).join(" + ")}. <Link href="/reports/rates" className="underline">Exchange rates</Link></p>}
                  </div>
                  <div className="md:w-36 md:text-right"><HealthBadge b={b} /></div>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
    </>
  );
}
