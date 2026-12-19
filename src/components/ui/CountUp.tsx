"use client";
import { useEffect, useRef } from "react";

/** Counts up to an already formatted amount. The exact text is on the page from the start, and it's what the count ends on. */
export function CountUp({ text, className }: { text: string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = ref.current, m = /[\d,]+(?:\.(\d+))?/.exec(text);
    if (!el || !m || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const target = Number(m[0].replace(/,/g, "")), digits = m[1]?.length ?? 0;
    if (!target || !Number.isFinite(target)) return;
    const f = new Intl.NumberFormat("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
    const start = performance.now();
    let id = requestAnimationFrame(function step(now) {
      const t = Math.min(1, Math.max(0, (now - start) / 800));
      el.dataset.shown = t < 1 ? text.replace(m[0], f.format(target * (1 - (1 - t) ** 4))) : "";
      if (t < 1) id = requestAnimationFrame(step); else delete el.dataset.shown;
    });
    return () => { cancelAnimationFrame(id); delete el.dataset.shown; };
  }, [text]);
  return <span ref={ref} className={`count-up num ${className ?? ""}`}>{text}</span>;
}
