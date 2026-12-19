import { Logo } from "@/components/ui/primitives";

/** Decoration only, so there are no numbers on it: what's paid is solid, what's still to come is hatched. */
const BLOCKS = [34, 52, 44, 66, 58, 82, 70];
const SOLID = ["bg-primary", "bg-[#3730A3]", "bg-[#A5B4FC]"], HATCHED = ["hatch-forecast bg-white/85", "hatch-forecast bg-[#DBE6FE]", "hatch-forecast bg-[#EFF4FF]"];

function Scene() {
  return (
    <div aria-hidden className="h-[320px] w-full max-w-[520px]" style={{ perspective: 1500 }}>
      <div className="solid-3d sway relative mx-8 flex h-[260px] items-end gap-4">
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
  );
}

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh bg-canvas lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
      <div className="flex min-h-dvh flex-col">
        <header className="px-8 py-6"><Logo /></header>
        <main className="flex flex-1 items-start justify-center px-4 pt-[6vh] pb-16"><div className="enter w-full max-w-[400px]">{children}</div></main>
        <footer className="px-8 py-6 text-[12.5px] text-muted">Access is by invitation only. Ask your finance administrator for an invite.</footer>
      </div>
      <aside className="hidden flex-col justify-center gap-8 overflow-hidden border-l border-line bg-primary-soft px-14 lg:flex">
        <Scene />
        <p className="max-w-md font-display text-[26px] leading-snug font-extrabold tracking-[-0.02em] text-balance">Know what renews next, what it costs, and who signed it off.</p>
      </aside>
    </div>
  );
}
