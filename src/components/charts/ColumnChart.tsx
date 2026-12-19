import Link from "next/link";
import { formatMoney, toDecimal } from "@/lib/money";
import { cn } from "@/lib/utils";

export type Tone = "paid" | "billed" | "forecast";
export const TONE_FILL: Record<Tone, string> = { paid: "bg-success", billed: "bg-primary", forecast: "hatch-forecast" };
export type ColumnPoint = { key: string; short: string; long: string; amount: string; href?: string; note?: string; /** A limit drawn across this column. */ limit?: string };

/** Round axis steps (1, 2, 2.5 or 5 times a power of ten) that leave the tallest column some air. */
export function axisTicks(max: number): number[] {
  if (max <= 0) return [0];
  const raw = max / 3, pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw)!;
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => i * step);
}

const H = 180;

/**
 * Columns over time, drawn on the server. Each column is focusable and shows its value on hover and focus;
 * the same numbers are always in a table next to the chart. Heights use JS numbers, amounts never do.
 */
export function ColumnChart({ points, currency, tone, label }: { points: ColumnPoint[]; currency: string; tone: Tone; label: string }) {
  const num = (a: string | undefined) => Math.max(0, toDecimal(a ?? 0).toNumber());
  const ticks = axisTicks(Math.max(...points.map((p) => Math.max(num(p.amount), num(p.limit)))));
  const top = ticks.at(-1)! || 1;
  const axis = (v: number) => new Intl.NumberFormat("en-US", { notation: top >= 10_000 ? "compact" : "standard", maximumFractionDigits: top < 10 ? 2 : 1 }).format(v);
  const every = Math.ceil(points.length / 12);
  return (
    <figure className="m-0" role="group" aria-label={label}>
      <div className="flex gap-2">
        <div aria-hidden className="relative w-11 shrink-0 text-right text-[11.5px] text-muted" style={{ height: H }}>
          {ticks.map((t) => <span key={t} className="num absolute right-0 translate-y-1/2" style={{ bottom: `${(t / top) * 100}%` }}>{axis(t)}</span>)}
        </div>
        <div className="min-w-0 flex-1">
          <div className="relative" style={{ height: H }}>
            {ticks.map((t) => <div key={t} aria-hidden className={cn("absolute inset-x-0 h-px", t === 0 ? "bg-line" : "bg-line-soft")} style={{ bottom: `${(t / top) * 100}%` }} />)}
            <div className="absolute inset-0 flex">
              {points.map((p, i) => {
                const value = formatMoney(p.amount, currency), h = (num(p.amount) / top) * 100;
                const body = (
                  <>
                    {num(p.amount) > 0 && <span aria-hidden className="absolute bottom-0 left-1/2 w-[62%] max-w-6 -translate-x-1/2" style={{ height: `max(2px, ${h}%)` }}><span className={cn("rise block h-full rounded-t-[4px] transition-opacity group-hover:opacity-80", TONE_FILL[tone])} style={{ "--i": i } as React.CSSProperties} /></span>}
                    {p.limit !== undefined && <span aria-hidden className="absolute left-1/2 w-[92%] max-w-9 -translate-x-1/2 border-t-[1.5px] border-dashed border-ink-2" style={{ bottom: `${(num(p.limit) / top) * 100}%` }} />}
                    <span role="tooltip" className={cn("pointer-events-none absolute z-20 hidden rounded-[var(--radius-control)] border border-line bg-surface px-2.5 py-1.5 text-left text-[12px] whitespace-nowrap text-muted shadow-[var(--shadow-pop)] group-hover:block group-focus-visible:block",
                      i < points.length / 3 ? "left-0" : i >= (points.length * 2) / 3 ? "right-0" : "left-1/2 -translate-x-1/2")} style={{ bottom: `calc(${Math.min(h, 72)}% + 6px)` }}>
                      <span className="num block text-[13px] font-semibold text-ink">{value}</span>
                      {p.long}
                      {p.limit !== undefined && <span className="num block">Limit {formatMoney(p.limit, currency)}</span>}
                      {p.note && <span className="block text-warning-ink">{p.note}</span>}
                    </span>
                  </>
                );
                const cls = "group relative block h-full min-w-0 flex-1 outline-offset-0";
                const name = `${p.long}: ${value}${p.limit !== undefined ? `, limit ${formatMoney(p.limit, currency)}` : ""}${p.note ? `, ${p.note}` : ""}`;
                return p.href ? <Link key={p.key} href={p.href} aria-label={name} className={cls}>{body}</Link> : <span key={p.key} tabIndex={0} role="img" aria-label={name} className={cls}>{body}</span>;
              })}
            </div>
          </div>
          <div aria-hidden className="mt-1.5 flex text-[11.5px] text-muted">
            {points.map((p, i) => <span key={p.key} className={cn("min-w-0 flex-1 text-center whitespace-nowrap", points.length > 8 && (points.length - 1 - i) % 2 === 1 && "max-sm:invisible")}>{i % every === 0 ? p.short : ""}</span>)}
          </div>
        </div>
      </div>
    </figure>
  );
}
