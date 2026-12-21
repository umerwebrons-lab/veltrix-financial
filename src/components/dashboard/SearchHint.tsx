"use client";
import { Search } from "lucide-react";

export function SearchHint() {
  return (
    <button type="button" onClick={() => window.dispatchEvent(new Event("veltrix:search"))}
      className="inline-flex items-center gap-2 rounded-full border border-dashed border-line px-3.5 py-1.5 text-[13px] text-muted transition-colors hover:border-faint hover:text-ink-2">
      <Search size={15} aria-hidden />Find anything<kbd className="font-mono text-[11px]">Ctrl K</kbd>
    </button>
  );
}
