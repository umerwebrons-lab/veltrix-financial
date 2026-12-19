"use client";
import { useState } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { axisTicks } from "@/components/charts/ColumnChart";
import { useTurn } from "./useTurn";

/** Heights are numbers; every amount that can be read is text formatted on the server. */
export type MonthPoint = { key: string; short: string; long: string; paid: number; expected: number; paidText: string; expectedText: string; href?: string; now?: boolean };

const DEPTH = 96, BAR = 26, START: [number, number] = [-17, -27];
const FACE = {
  paid: { front: "bg-success", side: "bg-[#0A8F66]", top: "bg-[#6EE7B7]" },
  expected: { front: "hatch-forecast bg-white/85", side: "hatch-forecast bg-[#DBE6FE]/90", top: "hatch-forecast bg-[#EFF4FF]" },
};

function Block({ height, tone, i }: { height: number; tone: keyof typeof FACE; i: number }) {
  const f = FACE[tone];
  return (
    <span className="solid-3d rise relative block w-full" style={{ height: `${height}%`, "--i": i } as React.CSSProperties}>
      <span className={cn("absolute inset-0", f.front)} />
      <span className={cn("absolute inset-y-0 left-full", f.side)} style={{ width: BAR, transformOrigin: "left", transform: "rotateY(90deg)" }} />
      <span className={cn("absolute inset-y-0 right-full", f.side)} style={{ width: BAR, transformOrigin: "right", transform: "rotateY(-90deg)" }} />
      <span className={cn("absolute inset-x-0 bottom-full", f.top)} style={{ height: BAR, transformOrigin: "bottom", transform: "rotateX(90deg)" }} />
    </span>
  );
}

/** Months as solid blocks on a floor. "Flat" turns the same chart to face the reader, for exact comparison. */
export function SpendLandscape({ points, currency }: { points: MonthPoint[]; currency: string }) {
  const current = Math.max(0, points.findIndex((p) => p.now));
  const [active, setActive] = useState(current), [flat, setFlat] = useState(false);
  const { scene, turnTo, handlers } = useTurn({ x: "--rx", y: "--ry", start: START, limitX: [-42, 0], limitY: [-56, 56] });
  const ticks = axisTicks(Math.max(...points.map((p) => p.paid + p.expected), 0)), top = ticks.at(-1)! || 1;
  const axis = new Intl.NumberFormat("en-US", { notation: top >= 10_000 ? "compact" : "standard", maximumFractionDigits: top < 10 ? 2 : 1 });
  const a = points[active]!;
  const view = (f: boolean) => { setFlat(f); turnTo(f ? [0, 0] : START); };
  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <dl className="flex min-h-11 flex-wrap items-end gap-x-6 gap-y-1 text-[12.5px] text-muted">
          <div><dt className="sr-only">Month</dt><dd className="font-display text-[15px] font-bold text-ink">{a.long}</dd></div>
          {(a.paid > 0 || a.expected === 0) && <div><dt className="flex items-center gap-1.5"><span aria-hidden className="size-2.5 rounded-[2px] bg-success" />Paid</dt><dd className="num text-[14px] font-semibold text-ink">{a.paidText}</dd></div>}
          {a.expected > 0 && <div><dt className="flex items-center gap-1.5"><span aria-hidden className="hatch-forecast size-2.5 rounded-[2px]" />Expected</dt><dd className="num text-[14px] font-semibold text-ink">{a.expectedText}</dd></div>}
        </dl>
        <div role="group" aria-label="Chart view" className="flex rounded-full bg-wash p-0.5 text-[12.5px] font-medium">
          {([["3D", false], ["Flat", true]] as const).map(([label, f]) => (
            <button key={label} type="button" aria-pressed={flat === f} onClick={() => view(f)} className={cn("rounded-full px-3 py-1 transition-colors", flat === f ? "bg-surface text-ink shadow-[var(--shadow-panel)]" : "text-muted hover:text-ink")}>{label}</button>
          ))}
        </div>
      </div>
      <div className="relative cursor-grab touch-pan-y overflow-hidden select-none active:cursor-grabbing" style={{ height: 330, perspective: 1900 }} role="group" aria-label={`Paid and expected per month in ${currency}`} onMouseLeave={() => setActive(current)} {...handlers}>
        <div ref={scene} className="solid-3d absolute top-12 right-[6%] bottom-16 left-[8%] transition-transform duration-500 ease-out"
          style={{ transform: "translateZ(-40px) rotateX(var(--rx,-17deg)) rotateY(var(--ry,-27deg))" }}>
          {/* A hair below the wall: browsers cut up planes that cross, and then drop pieces of the axis. */}
          <div aria-hidden className="absolute inset-x-0 -bottom-px border border-line bg-canvas" style={{ height: DEPTH, transformOrigin: "bottom", transform: "rotateX(90deg)" }} />
          <div aria-hidden className="absolute inset-0" style={{ transform: `translateZ(-${DEPTH}px)` }}>
            {ticks.filter((t) => t > 0).map((t) => (
              <div key={t} className="absolute inset-x-0 h-px bg-line" style={{ bottom: `${(t / top) * 100}%` }}>
                <span className="num absolute right-full mr-2 -translate-y-1/2 text-[11.5px] text-muted">{axis.format(t)}</span>
              </div>
            ))}
          </div>
          <div className="solid-3d absolute inset-0 flex" style={{ transform: `translateZ(-${(DEPTH - BAR) / 2}px)` }}>
            <span aria-hidden className="absolute inset-x-0 bottom-0 h-px bg-line" />
            {points.map((p, i) => {
              const name = `${p.long}: ${[p.paid > 0 || p.expected === 0 ? `${p.paidText} paid` : "", p.expected > 0 ? `${p.expectedText} expected` : ""].filter(Boolean).join(", ")}`;
              const on = { onMouseEnter: () => setActive(i), onFocus: () => setActive(i) };
              const cls = "solid-3d relative flex h-full min-w-0 flex-1 flex-col items-center justify-end outline-offset-0";
              const body = (
                <>
                  <span aria-hidden className="solid-3d flex h-full w-[56%] max-w-8 flex-col justify-end">
                    {p.expected > 0 && <Block height={Math.max(1, (p.expected / top) * 100)} tone="expected" i={i + 4} />}
                    {p.paid > 0 && <Block height={Math.max(1, (p.paid / top) * 100)} tone="paid" i={i} />}
                  </span>
                  <span aria-hidden className={cn("absolute top-full mt-1 text-[11.5px] whitespace-nowrap", i === active ? "font-semibold text-ink" : "text-muted", (points.length - 1 - i) % 2 === 1 && "max-sm:invisible")} style={{ transform: `translateZ(${(DEPTH - BAR) / 2 + 10}px)` }}>{p.short}</span>
                </>
              );
              return p.href ? <Link key={p.key} href={p.href} draggable={false} aria-label={name} className={cls} {...on}>{body}</Link> : <span key={p.key} role="img" tabIndex={0} aria-label={name} className={cls} {...on}>{body}</span>;
            })}
          </div>
        </div>
      </div>
      <p className="text-[12.5px] text-muted">Drag to turn the chart. Point at a month to read it{points.some((p) => p.href) && ", or open it to see what changed"}.</p>
    </div>
  );
}
