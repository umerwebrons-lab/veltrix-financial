"use client";
import { useRef } from "react";

/** Decoration only, so there are no numbers on it: what's paid is solid, what's still to come is hatched. It turns towards the pointer. */
const BLOCKS = [34, 52, 44, 66, 58, 82, 70];
const SOLID = ["bg-primary", "bg-[#3730A3]", "bg-[#A5B4FC]"], HATCHED = ["hatch-forecast bg-white/85", "hatch-forecast bg-[#DBE6FE]", "hatch-forecast bg-[#EFF4FF]"];

export function AuthScene() {
  const ref = useRef<HTMLDivElement>(null);
  const turn = (e: React.PointerEvent) => {
    const el = ref.current;
    if (!el || e.pointerType !== "mouse" || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const r = e.currentTarget.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5;
    el.classList.remove("sway");
    el.style.transform = `rotateX(${(-18 + y * 14).toFixed(1)}deg) rotateY(${(-28 + x * 30).toFixed(1)}deg)`;
  };
  const rest = () => { const el = ref.current; if (el) { el.style.transform = ""; el.classList.add("sway"); } };
  return (
    <div aria-hidden className="flex w-full justify-center" onPointerMove={turn} onPointerLeave={rest}>
      <div className="h-[320px] w-full max-w-[520px]" style={{ perspective: 1500 }}>
        <div ref={ref} className="solid-3d sway relative mx-8 flex h-[260px] items-end gap-4 transition-transform duration-500 ease-out">
          <div className="absolute -inset-x-6 bottom-0 h-[150px] rounded-[6px] border border-line bg-surface" style={{ transformOrigin: "bottom", transform: "translateZ(50px) rotateX(90deg)" }} />
          {BLOCKS.map((h, i) => {
            const f = i > 4 ? HATCHED : SOLID;
            return (
              <div key={i} className="solid-3d rise relative flex-1" style={{ height: `${h}%`, "--i": i * 3 } as React.CSSProperties}>
                <span className={`absolute inset-0 ${f[0]}`} />
                <span className={`absolute inset-y-0 left-full w-10 ${f[1]}`} style={{ transformOrigin: "left", transform: "rotateY(90deg)" }} />
                <span className={`absolute inset-x-0 bottom-full h-10 ${f[2]}`} style={{ transformOrigin: "bottom", transform: "rotateX(90deg)" }} />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
