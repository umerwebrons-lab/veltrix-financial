import Link from "next/link";
import { Search } from "lucide-react";
import { cn } from "@/lib/utils";

/** URL-driven filter tabs (server-rendered, shareable, back-button friendly). */
export function FilterTabs({ base, param = "filter", current, items, keep }: {
  base: string; param?: string; current: string; items: { key: string; label: string; count?: number }[]; keep?: Record<string, string | undefined>;
}) {
  return (
    <nav aria-label="Filter" className="flex flex-wrap gap-1">
      {items.map((i) => {
        const qs = new URLSearchParams();
        for (const [k, v] of Object.entries(keep ?? {})) if (v) qs.set(k, v);
        qs.set(param, i.key);
        const active = i.key === current;
        return (
          <Link key={i.key} href={`${base}?${qs}`} aria-current={active ? "page" : undefined}
            className={cn("rounded-full px-3 py-1 text-[13px] font-medium transition-colors",
              active ? "bg-ink text-white" : "text-ink-2 hover:bg-wash")}>
            {i.label}{i.count !== undefined && <span className={cn("ml-1.5 num", active ? "text-white/70" : "text-faint")}>{i.count}</span>}
          </Link>
        );
      })}
    </nav>
  );
}

export function SearchBox({ action, defaultValue, placeholder, hidden }: { action: string; defaultValue?: string; placeholder: string; hidden?: Record<string, string | undefined> }) {
  return (
    <form action={action} role="search" className="relative w-full sm:w-72">
      {Object.entries(hidden ?? {}).map(([k, v]) => v ? <input key={k} type="hidden" name={k} value={v} /> : null)}
      <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
      <input name="q" defaultValue={defaultValue} placeholder={placeholder} aria-label={placeholder} maxLength={100}
        className="h-9 w-full rounded-[var(--radius-control)] border border-line bg-surface pl-9 pr-3 text-[13.5px] placeholder:text-faint focus:border-primary focus:outline-none focus:ring-3 focus:ring-primary/15" />
    </form>
  );
}
