"use client";
import { useState } from "react";
import { axisTicks } from "@/components/charts/ColumnChart";
import { formatMoney, toDecimal } from "@/lib/money";

type Day = { day: number; total: string };
const W = 640, H = 190;

/** How fast the month is filling up: running totals per day, against the month before. */
export function MonthPace({ before, paid, expected, names, currency }: { before: Day[]; paid: Day[]; expected: Day[]; names: { before: string; now: string }; currency: string }) {
  const last = paid.length;
  const [day, setDay] = useState(last);
  const days = Math.max(before.length, paid.length, expected.at(-1)?.day ?? 0);
  const n = (v: string) => Math.max(0, toDecimal(v).toNumber());
  const ticks = axisTicks(Math.max(0, ...[...before, ...paid, ...expected].map((d) => n(d.total)))), top = ticks.at(-1)! || 1;
  const axis = new Intl.NumberFormat("en-US", { notation: top >= 10_000 ? "compact" : "standard", maximumFractionDigits: top < 10 ? 2 : 1 });
  const x = (d: number) => ((d - 1) / Math.max(1, days - 1)) * W, y = (v: string) => H - (n(v) / top) * H;
  // Money arrives on a day, not gradually in between, so the line moves in steps.
  const path = (ds: Day[]) => ds.map((d, i) => (i ? `H${x(d.day)}V${y(d.total)}` : `M${x(d.day)},${y(d.total)}`)).join("");
  const at = (ds: Day[]) => ds.find((d) => d.day === day);
  const now = at(paid), later = day > last ? at(expected) : undefined, then = at(before) ?? before.at(-1);
  const pick = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setDay(Math.min(days, Math.max(1, Math.round(((e.clientX - r.left) / r.width) * (days - 1)) + 1)));
  };
  const text = `Day ${day}: ${now ? `${formatMoney(now.total, currency)} paid in ${names.now}` : later ? `${formatMoney(later.total, currency)} expected in ${names.now}` : `no figure for ${names.now}`}, ${then ? formatMoney(then.total, currency) : "nothing"} in ${names.before}`;
  return (
    <figure className="m-0">
      <dl className="flex flex-wrap items-end gap-x-7 gap-y-1 text-[12.5px] text-muted">
        <div><dt className="sr-only">Day</dt><dd className="font-display text-[15px] font-bold text-ink">Up to day {day}</dd></div>
        <div><dt className="flex items-center gap-1.5"><span aria-hidden className={later ? "w-4 border-t-2 border-dashed border-secondary" : "h-0.5 w-4 bg-success"} />{names.now}{later && ", expected"}</dt><dd className="num text-[14px] font-semibold text-ink">{now || later ? formatMoney((now ?? later)!.total, currency) : "—"}</dd></div>
        <div><dt className="flex items-center gap-1.5"><span aria-hidden className="h-0.5 w-4 bg-faint" />{names.before}</dt><dd className="num text-[14px] font-semibold text-ink">{then ? formatMoney(then.total, currency) : "—"}</dd></div>
      </dl>
      <div className="mt-5 flex gap-2">
        <div aria-hidden className="relative w-11 shrink-0 text-right text-[11.5px] text-muted" style={{ height: H }}>
          {ticks.map((t) => <span key={t} className="num absolute right-0 translate-y-1/2" style={{ bottom: `${(t / top) * 100}%` }}>{axis.format(t)}</span>)}
        </div>
        <div className="min-w-0 flex-1">
          <div className="relative cursor-crosshair touch-pan-y" style={{ height: H }} role="slider" tabIndex={0} aria-label="Day of the month" aria-valuemin={1} aria-valuemax={days} aria-valuenow={day} aria-valuetext={text}
            onPointerMove={pick} onPointerDown={pick} onPointerLeave={() => setDay(last)}
            onKeyDown={(e) => {
              const to = { ArrowRight: day + 1, ArrowUp: day + 1, ArrowLeft: day - 1, ArrowDown: day - 1, Home: 1, End: days }[e.key];
              if (to !== undefined) { e.preventDefault(); setDay(Math.min(days, Math.max(1, to))); }
            }}>
            {ticks.map((t) => <div key={t} aria-hidden className={t === 0 ? "absolute inset-x-0 h-px bg-line" : "absolute inset-x-0 h-px bg-line-soft"} style={{ bottom: `${(t / top) * 100}%` }} />)}
            <svg aria-hidden viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="reveal absolute inset-0 h-full w-full overflow-visible">
              {paid.length > 0 && <path d={`${path(paid)}V${H}H0Z`} className="fill-success/10" />}
              <g fill="none" strokeWidth={2} strokeLinejoin="round">
                <path d={path(before)} vectorEffect="non-scaling-stroke" className="stroke-faint" />
                {expected.length > 0 && <path d={path(expected)} vectorEffect="non-scaling-stroke" strokeDasharray="5 4" className="stroke-secondary" />}
                <path d={path(paid)} vectorEffect="non-scaling-stroke" className="stroke-success" strokeWidth={2.5} />
              </g>
            </svg>
            <span aria-hidden className="pointer-events-none absolute inset-y-0 w-px bg-ink/25" style={{ left: `${(x(day) / W) * 100}%` }} />
            {[then && { v: then.total, c: "bg-faint" }, (now ?? later) && { v: (now ?? later)!.total, c: now ? "bg-success" : "bg-secondary" }].map((p, i) => p && (
              <span key={i} aria-hidden className={`pointer-events-none absolute size-2.5 -translate-x-1/2 translate-y-1/2 rounded-full ring-2 ring-surface ${p.c}`} style={{ left: `${(x(day) / W) * 100}%`, bottom: `${(n(p.v) / top) * 100}%` }} />
            ))}
          </div>
          <div aria-hidden className="relative mt-1.5 h-4 text-[11.5px] text-muted">
            {[1, 8, 15, 22, days].map((d) => <span key={d} className="num absolute -translate-x-1/2" style={{ left: `${(x(d) / W) * 100}%` }}>{d}</span>)}
          </div>
        </div>
      </div>
    </figure>
  );
}
