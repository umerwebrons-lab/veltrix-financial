import Link from "next/link";
import { TrendingDown, TrendingUp } from "lucide-react";
import { formatMoney, toDecimal } from "@/lib/money";
import type { Change } from "@/lib/month-comparison";
import { cn } from "@/lib/utils";

export const signed = (v: string, currency: string) => { const d = toDecimal(v); return `${d.gt(0) ? "+" : d.lt(0) ? "−" : ""}${formatMoney(d.abs(), currency)}`; };

/** Services whose cost changed, with how much and why. Direction is always in the sign and the words, not just the colour. */
export function ChangeList({ rows, currency, max, previous, yearly = false }: { rows: Change[]; currency: string; /** Largest change on the page, so bars compare across lists. */ max: number; previous: string; yearly?: boolean }) {
  return (
    <ul className="divide-y divide-line-soft">
      {rows.map((c, i) => {
        const d = toDecimal(c.delta), tone = c.direction === "timing" ? "bg-faint" : d.gt(0) ? "bg-warning" : "bg-success";
        return (
          <li key={c.key} className="px-5 py-3">
            <div className="flex items-baseline justify-between gap-4">
              <p className="min-w-0 truncate font-medium">{c.href ? <Link href={c.href} className="hover:text-primary">{c.label}</Link> : c.label}</p>
              <p className={cn("num shrink-0 font-semibold", c.direction === "timing" ? "text-ink-2" : d.gt(0) ? "text-warning-ink" : "text-success-ink")}>{signed(c.delta, currency)}{c.percent && <span className="ml-1.5 text-[12.5px] font-medium text-muted">{Number(c.percent) > 0 ? "+" : "−"}{Math.abs(Number(c.percent))}%</span>}</p>
            </div>
            <span aria-hidden className={cn("grow-x mt-1.5 block h-1.5 rounded-full", tone)} style={{ width: `max(3px, ${max ? (d.abs().toNumber() / max) * 100 : 0}%)`, "--i": i } as React.CSSProperties} />
            <p className="mt-1.5 flex flex-wrap justify-between gap-x-4 text-[12.5px] text-muted">
              <span>{c.reason}{c.vendor && c.vendor !== c.label && `, ${c.vendor}`}</span>
              <span className="num">{formatMoney(c.before, currency)} in {previous}, now {formatMoney(c.now, currency)}</span>
            </p>
            {yearly && c.perYear && <p className="text-[12.5px] text-ink-2">About {formatMoney(toDecimal(c.perYear).abs(), currency)} {d.gt(0) ? "more" : "less"} over a year.</p>}
          </li>
        );
      })}
    </ul>
  );
}

export function ChangeHeading({ up, amount, currency }: { up: boolean; amount: string; currency: string }) {
  const Icon = up ? TrendingUp : TrendingDown;
  return (
    <h3 className="flex items-center gap-2 text-[14px] font-bold">
      <span aria-hidden className={cn("grid size-7 place-items-center rounded-[var(--radius-control)]", up ? "bg-warning-soft text-warning-ink" : "bg-success-soft text-success-ink")}><Icon size={16} /></span>
      {up ? "Costs that went up" : "Costs you cut"}
      <span className="num ml-auto text-[14px] font-bold">{signed(amount, currency)}</span>
    </h3>
  );
}

export const largest = (...lists: Change[][]) => Math.max(0, ...lists.flat().map((c) => toDecimal(c.delta).abs().toNumber()));
