"use client";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { useTurn } from "./useTurn";

export type Slice = { key: string; label: string; share: number; amount: string };
export type RingView = { key: string; label: string; slices: Slice[] };

/** Checked for colour-blind separation and contrast on white; grey is always "Everything else". */
const COLORS = ["#4F46E5", "#0D9488", "#D97706", "#DB2777", "#0284C7"], REST = "#94A3B8";
const R = 70, C = 2 * Math.PI * R, LAYERS = 13;

export function SpendRing({ views, total }: { views: RingView[]; total: string }) {
  const [by, setBy] = useState(views[0]!.key), [active, setActive] = useState<string | null>(null);
  const { scene, handlers } = useTurn({ x: "--tilt", y: "--spin", start: [54, -28], limitX: [0, 68], limitY: [-3600, 3600], speed: 0.5 });
  const { slices } = views.find((v) => v.key === by)!;
  const color = (s: Slice, i: number) => (s.key === "rest" ? REST : COLORS[i % COLORS.length]!);
  const starts = slices.map((_, i) => slices.slice(0, i).reduce((t, s) => t + s.share, 0));
  const shown = slices.find((s) => s.key === active);
  return (
    <div className="px-5 pt-3 pb-4">
      <div role="group" aria-label="Break down by" className="flex flex-wrap gap-1">
        {views.map((v) => <button key={v.key} type="button" aria-pressed={v.key === by} onClick={() => { setBy(v.key); setActive(null); }} className={cn("rounded-full px-3 py-1 text-[13px] font-medium transition-colors", v.key === by ? "bg-ink text-white" : "text-ink-2 hover:bg-wash")}>{v.label}</button>)}
      </div>
      <div className="relative mx-auto h-[190px] w-full max-w-[260px] cursor-grab touch-pan-y overflow-hidden select-none active:cursor-grabbing" style={{ perspective: 1100 }} {...handlers}>
        <div ref={scene} aria-hidden className="solid-3d absolute top-1/2 left-1/2 -mt-[104px] -ml-[104px] size-[208px] transition-transform duration-300" style={{ transform: "rotateX(var(--tilt,54deg)) rotateZ(var(--spin,-28deg))" }}>
          <div key={by} className="solid-3d ring-in absolute inset-0">
            {Array.from({ length: LAYERS }, (_, l) => {
              const face = l === LAYERS - 1;
              return (
                <svg key={l} viewBox="-104 -104 208 208" className="absolute inset-0" style={{ transform: `translateZ(${(l - LAYERS / 2) * 1.7}px)`, filter: face ? undefined : "brightness(0.74)", pointerEvents: face ? "auto" : "none" }}>
                  {slices.map((s, i) => {
                    const len = Math.max(0.5, (s.share / 100) * C - (slices.length > 1 ? 2.5 : 0));
                    return <circle key={s.key} r={R} fill="none" stroke={color(s, i)} strokeWidth={s.key === active ? 46 : 38} strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-(starts[i]! / 100) * C}
                      className="transition-[stroke-width] duration-200" onPointerEnter={() => setActive(s.key)} onPointerLeave={() => setActive(null)} />;
                  })}
                </svg>
              );
            })}
          </div>
        </div>
      </div>
      <p className="mb-2 truncate text-center text-[13px] text-muted">{shown ? <><span className="font-semibold text-ink">{shown.label}</span>, {shown.share.toFixed(1)}%</> : <>Total <span className="num font-semibold text-ink">{total}</span></>}</p>
      <ul className="flex flex-col">
        {slices.map((s, i) => (
          <li key={s.key} tabIndex={0} onMouseEnter={() => setActive(s.key)} onMouseLeave={() => setActive(null)} onFocus={() => setActive(s.key)} onBlur={() => setActive(null)}
            className={cn("flex items-center gap-2.5 rounded-[var(--radius-control)] px-2 py-1.5 text-[13px] transition-colors", active === s.key && "bg-wash")}>
            <span aria-hidden className="size-2.5 shrink-0 rounded-[3px]" style={{ background: color(s, i) }} />
            <span className="min-w-0 flex-1 truncate text-ink-2">{s.label}</span>
            <span className="num text-muted">{s.share.toFixed(1)}%</span>
            <span className="num w-28 text-right font-medium">{s.amount}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
