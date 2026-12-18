"use client";
import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Upload } from "lucide-react";
import { cn } from "@/lib/utils";
import { uploadDocumentAction } from "@/server/actions/documents";

type Item = { key: number; name: string; state: "waiting" | "sending" | "done" | "existing" | "error"; id?: string; error?: string };
const MAX_FILES = 20;
let nextKey = 1;

/** Sends files one at a time, so one bad file doesn't stop the rest. Validation happens on the server. */
export function UploadBox({ maxMb }: { maxMb: number }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  async function send(list: FileList | null) {
    const all = [...(list ?? [])];
    const files = all.slice(0, MAX_FILES);
    if (!files.length || busy) return;
    setBusy(true);
    setNotice(all.length > MAX_FILES ? `Only the first ${MAX_FILES} files were taken. Upload the other ${all.length - MAX_FILES} next.` : null);
    const queue: Item[] = files.map((f) => ({ key: nextKey++, name: f.name, state: "waiting" }));
    setItems(queue);
    const patch = (key: number, p: Partial<Item>) => setItems((xs) => xs.map((x) => (x.key === key ? { ...x, ...p } : x)));
    for (const [i, file] of files.entries()) {
      const key = queue[i]!.key;
      if (file.size > maxMb * 1024 * 1024) { patch(key, { state: "error", error: `Larger than ${maxMb} MB.` }); continue; }
      patch(key, { state: "sending" });
      const form = new FormData();
      form.set("file", file);
      try {
        const r = await uploadDocumentAction(undefined, form);
        if (r?.error) patch(key, { state: "error", error: r.error });
        else patch(key, { state: r?.data?.existing ? "existing" : "done", id: String(r?.data?.id ?? "") });
      } catch {
        patch(key, { state: "error", error: "The upload didn't go through. Check your connection and try again." });
      }
    }
    setBusy(false);
    if (input.current) input.current.value = "";
    router.refresh();
  }

  return (
    <div>
      <label
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); void send(e.dataTransfer.files); }}
        className={cn(
          "flex cursor-pointer flex-wrap items-center gap-4 rounded-[var(--radius-panel)] border border-dashed px-5 py-5 transition-colors focus-within:border-primary focus-within:ring-3 focus-within:ring-primary/15",
          over ? "border-primary bg-primary-soft" : "border-faint bg-surface hover:bg-wash", busy && "pointer-events-none opacity-70")}
      >
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-primary-soft text-primary"><Upload aria-hidden className="size-5" /></span>
        <span className="min-w-0">
          <span className="block text-[14px] font-semibold">{busy ? "Uploading…" : "Drop invoices here, or choose files"}</span>
          <span className="block text-[13px] text-muted">PDF, PNG, JPEG or WebP, up to {maxMb} MB each.</span>
        </span>
        <input ref={input} type="file" name="file" multiple accept="application/pdf,image/png,image/jpeg,image/webp" className="sr-only" disabled={busy} onChange={(e) => void send(e.target.files)} />
      </label>
      {notice && <p className="mt-2 text-[13px] text-warning-ink">{notice}</p>}
      {items.length > 0 && (
        <ul aria-live="polite" className="mt-3 flex flex-col gap-1 text-[13px]">
          {items.map((i) => (
            <li key={i.key} className="flex flex-wrap gap-x-2">
              <span className="max-w-[20rem] truncate font-medium">{i.name}</span>
              {i.state === "waiting" && <span className="text-muted">Waiting</span>}
              {i.state === "sending" && <span className="text-muted">Uploading…</span>}
              {i.state === "done" && <span className="text-success-ink">Uploaded</span>}
              {i.state === "existing" && <span className="text-ink-2">Already uploaded. <Link href={`/documents/${i.id}`} className="text-primary hover:underline">Open it</Link></span>}
              {i.state === "error" && <span role="alert" className="text-danger-ink">{i.error}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
