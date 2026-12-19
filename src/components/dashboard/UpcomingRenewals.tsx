"use client";
import { useState } from "react";
import Link from "next/link";
import { daysBetween, formatDate } from "@/lib/dates";
import { formatMoney, sumMoney } from "@/lib/money";
import { RENEWAL_FILTERS, renewalWindow, type RenewalFilter } from "@/lib/renewal-window";
import { cn } from "@/lib/utils";
import { Select } from "@/components/ui/primitives";
import { Badge, StatusBadge } from "@/components/ui/status";

export type Upcoming = { id: string; kind: "renewal" | "domain" | "hosting"; href: string; date: string; name: string; vendor: string; detail: string; amount: string; currency: string; status: string; autoRenew: boolean };

const EMPTY: Record<RenewalFilter, string> = { all: "Nothing renews in the next 12 months.", week: "Nothing renews in the next 7 days.", month: "Nothing else renews this month.", next: "Nothing renews next month." };
const inDays = (n: number) => (n === 0 ? "Today" : n === 1 ? "Tomorrow" : `In ${n} days`);

export function UpcomingRenewals({ items, today }: { items: Upcoming[]; today: string }) {
  const [filter, setFilter] = useState<RenewalFilter>("all"), [kind, setKind] = useState<"any" | Upcoming["kind"]>("any");
  const ofKind = items.filter((i) => kind === "any" || i.kind === kind);
  const within = (f: RenewalFilter) => { const [from, to] = renewalWindow(f, today); return ofKind.filter((i) => i.date >= from && i.date <= to); };
  const shown = within(filter), [from, to] = renewalWindow(filter, today);
  const totals = [...Map.groupBy(shown, (i) => i.currency)].map(([c, rows]) => formatMoney(sumMoney(rows.map((r) => r.amount)), c));
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-soft px-5 py-3">
        <div role="group" aria-label="Show renewals" className="flex flex-wrap gap-1">
          {RENEWAL_FILTERS.map(([f, label]) => (
            <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)} className={cn("rounded-full px-3 py-1 text-[13px] font-medium transition-colors", filter === f ? "bg-ink text-white" : "text-ink-2 hover:bg-wash")}>
              {label} <span className={cn("num ml-0.5", filter === f ? "text-white/70" : "text-muted")}>{within(f).length}</span>
            </button>
          ))}
        </div>
        <Select aria-label="Type" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} className="h-8 w-36"><option value="any">All types</option><option value="renewal">Subscriptions</option><option value="domain">Domains</option><option value="hosting">Hosting</option></Select>
      </div>
      <p className="flex flex-wrap justify-between gap-x-4 px-5 pt-3 pb-2 text-[12.5px] text-muted" aria-live="polite">
        <span>{formatDate(from)} to {formatDate(to)}</span>
        {shown.length > 0 && <span>{shown.length} {shown.length === 1 ? "renewal" : "renewals"}, <span className="num font-semibold text-ink">{totals.join(" + ")}</span></span>}
      </p>
      {shown.length === 0 ? <p className="px-5 pt-8 pb-14 text-center text-[13.5px] text-muted">{EMPTY[filter]}</p> : (
        <div key={`${filter}${kind}`} className="relative max-h-[430px] overflow-y-auto pb-2" tabIndex={0} role="region" aria-label="Upcoming renewals">
          {[...Map.groupBy(shown, (i) => i.date.slice(0, 7))].map(([m, rows]) => (
            <section key={m}>
              <h3 className="sticky top-0 z-10 bg-surface px-5 py-1.5 text-[12.5px] font-semibold text-ink-2">{formatDate(`${m}-01`, { month: "long", year: "numeric" })}</h3>
              <ul>
                {rows.map((r) => {
                  const left = daysBetween(today, r.date);
                  return (
                    <li key={r.id}>
                      <Link href={r.href} className="group flex items-center gap-3.5 px-5 py-2.5 transition-colors hover:bg-canvas">
                        <span className={cn("grid w-11 shrink-0 place-items-center rounded-[var(--radius-control)] py-1 leading-none", left <= 7 ? "bg-warning-soft text-warning-ink" : "bg-wash text-ink-2")}>
                          <span className="text-[11px]">{formatDate(r.date, { month: "short" })}</span><span className="num mt-0.5 font-display text-[17px] font-extrabold">{formatDate(r.date, { day: "numeric" })}</span>
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium group-hover:text-primary">{r.name}</span>
                          <span className="block truncate text-[12.5px] text-muted">{inDays(left)}, {r.vendor}{r.detail && `, ${r.detail}`}</span>
                        </span>
                        <span className="shrink-0 text-right">
                          <span className="num block font-medium">{formatMoney(r.amount, r.currency)}</span>
                          {r.kind === "renewal" ? <StatusBadge status={r.status} /> : <Badge tone={r.autoRenew ? "forecast" : "warning"}>{r.kind === "domain" ? "Domain" : "Hosting"}</Badge>}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
    </>
  );
}
