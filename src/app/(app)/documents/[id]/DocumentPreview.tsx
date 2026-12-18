"use client";
import { useState } from "react";
import { ChevronLeft, ChevronRight, Download } from "lucide-react";
import { Button } from "@/components/ui/primitives";

export function DocumentPreview({ id, filename, pages }: { id: string; filename: string; pages: number }) {
  const [page, setPage] = useState(1);
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const go = (p: number) => { setFailed(false); setLoaded(false); setPage(p); };
  return (
    <div className="overflow-hidden rounded-[var(--radius-panel)] border border-line bg-surface">
      <div className="flex items-center justify-between gap-3 border-b border-line-soft px-4 py-2">
        <p className="min-w-0 truncate text-[13px] font-medium" title={filename}>{filename}</p>
        <div className="flex shrink-0 items-center gap-1">
          {pages > 1 && (
            <>
              <Button type="button" variant="ghost" className="px-2" aria-label="Previous page" disabled={page <= 1} onClick={() => go(page - 1)}><ChevronLeft className="size-4" /></Button>
              <span className="num text-[12.5px] text-muted">{page} of {pages}</span>
              <Button type="button" variant="ghost" className="px-2" aria-label="Next page" disabled={page >= pages} onClick={() => go(page + 1)}><ChevronRight className="size-4" /></Button>
            </>
          )}
          <a href={`/api/documents/${id}/file`} className="inline-flex h-9 items-center gap-1.5 rounded-[var(--radius-control)] px-2.5 text-[13px] font-medium text-ink-2 hover:bg-wash">
            <Download aria-hidden className="size-4" />Download
          </a>
        </div>
      </div>
      <div className="relative max-h-[78vh] min-h-[420px] overflow-auto bg-wash p-3">
        {!loaded && !failed && <p className="absolute inset-0 grid place-items-center text-[13.5px] text-muted">Loading page…</p>}
        {failed ? (
          <p className="px-4 py-16 text-center text-[13.5px] text-muted">This page can&apos;t be shown. Download the file to view it.</p>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- private, authorized image that must not be cached or optimized
          <img key={page} src={`/api/documents/${id}/preview?page=${page}`} alt={`Page ${page} of ${filename}`} onLoad={() => setLoaded(true)} onError={() => setFailed(true)}
            ref={(el) => { if (el?.complete && el.naturalWidth) setLoaded(true); }} className={`relative mx-auto w-full max-w-3xl bg-white shadow-sm ${loaded ? "" : "opacity-0"}`} />
        )}
      </div>
    </div>
  );
}
