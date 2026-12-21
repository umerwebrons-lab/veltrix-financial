"use client";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Building2, CornerDownLeft, FileText, Globe, LayoutGrid, Repeat, Search, Server } from "lucide-react";
import { searchAction } from "@/server/actions/search";
import type { SearchHit } from "@/server/queries/search";
import { cn } from "@/lib/utils";
import type { NavGroup } from "./nav";

const ICON = { vendor: Building2, subscription: Repeat, invoice: FileText, domain: Globe, hosting: Server, page: LayoutGrid };
type Item = { key: string; kind: keyof typeof ICON; title: string; detail: string; href: string };

/** Ctrl+K or ⌘K anywhere: jump to a page, or find a vendor, subscription, invoice or domain by name or number. */
export function QuickSearch({ groups }: { groups: NavGroup[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [active, setActive] = useState(0);
  const [pending, start] = useTransition();
  const input = useRef<HTMLInputElement>(null), dialog = useRef<HTMLDialogElement>(null), asked = useRef(0);

  useEffect(() => {
    const key = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setOpen((o) => !o); } };
    const show = () => setOpen(true);
    window.addEventListener("keydown", key); window.addEventListener("veltrix:search", show);
    return () => { window.removeEventListener("keydown", key); window.removeEventListener("veltrix:search", show); };
  }, []);
  useEffect(() => {
    const d = dialog.current; if (!d) return;
    if (open && !d.open) { d.showModal(); setTimeout(() => input.current?.focus(), 0); }
    if (!open && d.open) d.close();
  }, [open]);
  // Ask the server once typing pauses; an older answer never replaces a newer one.
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const type = (value: string) => {
    setQ(value); setActive(0); clearTimeout(timer.current);
    const text = value.trim(), id = ++asked.current;
    if (text.length < 2) { setHits([]); return; }
    timer.current = setTimeout(() => start(async () => { const r = await searchAction(text).catch(() => []); if (id === asked.current) { setHits(r); setActive(0); } }), 180);
  };

  const pages = useMemo(() => groups.flatMap((g) => g.items.map((i) => ({ key: `page:${i.href}`, kind: "page" as const, title: i.label, detail: g.label, href: i.href }))), [groups]);
  const items: Item[] = useMemo(() => {
    const t = q.trim().toLowerCase();
    const shownPages = t ? pages.filter((p) => p.title.toLowerCase().includes(t)) : pages;
    return [...shownPages, ...hits.map((h) => ({ key: `${h.kind}:${h.id}`, kind: h.kind, title: h.title, detail: h.detail, href: h.href }))];
  }, [q, hits, pages]);

  const go = (it: Item | undefined) => { if (!it) return; setOpen(false); type(""); router.push(it.href); };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(items.length - 1, a + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === "Enter") { e.preventDefault(); go(items[active]); }
  };
  const searching = q.trim().length >= 2;

  return (
    <dialog ref={dialog} onClose={() => setOpen(false)} onClick={(e) => { if (e.target === dialog.current) setOpen(false); }} aria-label="Search"
      className="mx-auto mt-[12vh] w-[min(640px,calc(100vw-24px))] max-w-none overflow-hidden rounded-[12px] border border-line bg-surface p-0 shadow-[var(--shadow-pop)] backdrop:bg-ink/30 backdrop:backdrop-blur-[2px]">
      <div className="flex items-center gap-3 border-b border-line-soft px-4">
        <Search size={18} aria-hidden className="shrink-0 text-faint" />
        <input ref={input} value={q} onChange={(e) => type(e.target.value)} onKeyDown={onKey} placeholder="Search vendors, subscriptions, invoices, domains or pages"
          role="combobox" aria-expanded aria-controls="quick-search-results" aria-activedescendant={items[active] ? `qs-${active}` : undefined} aria-label="Search"
          className="h-14 min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-faint" />
        {pending && <span aria-hidden className="size-4 animate-spin rounded-full border-2 border-line border-t-primary" />}
        <kbd className="hidden rounded border border-line px-1.5 py-0.5 font-mono text-[11px] text-muted sm:block">Esc</kbd>
      </div>
      <ul id="quick-search-results" role="listbox" aria-label="Results" className="max-h-[52vh] overflow-y-auto p-2">
        {items.length === 0 && <li className="px-3 py-8 text-center text-[13.5px] text-muted">{searching && !pending ? `Nothing matches "${q.trim()}".` : "Type at least two letters."}</li>}
        {items.map((it, i) => {
          const Icon = ICON[it.kind], first = i === 0 || items[i - 1]!.kind === "page" !== (it.kind === "page");
          return (
            <li key={it.key} id={`qs-${i}`} role="option" aria-selected={i === active}>
              {first && <p className="px-3 pt-2 pb-1 text-[12px] font-medium text-faint">{it.kind === "page" ? "Pages" : "Records"}</p>}
              <button type="button" tabIndex={-1} onMouseMove={() => setActive(i)} onClick={() => go(it)}
                className={cn("flex w-full items-center gap-3 rounded-[8px] px-3 py-2 text-left", i === active ? "bg-primary-soft" : "")}>
                <span className={cn("grid size-8 shrink-0 place-items-center rounded-[7px] border", i === active ? "border-[#C7D2FE] bg-white text-primary" : "border-line-soft bg-canvas text-muted")}><Icon size={15} aria-hidden /></span>
                <span className="min-w-0 flex-1"><span className="block truncate text-[13.5px] font-medium">{it.title}</span><span className="block truncate text-[12.5px] text-muted">{it.detail}</span></span>
                {i === active && <CornerDownLeft size={14} aria-hidden className="shrink-0 text-primary" />}
              </button>
            </li>
          );
        })}
      </ul>
    </dialog>
  );
}
