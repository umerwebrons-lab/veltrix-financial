"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Refreshes the page while documents are being read. Stops after three minutes. */
export function AutoRefresh({ everyMs = 2500 }: { everyMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    let left = Math.ceil(180_000 / everyMs);
    const t = setInterval(() => {
      if (--left <= 0) clearInterval(t);
      if (!document.hidden) router.refresh();
    }, everyMs);
    return () => clearInterval(t);
  }, [router, everyMs]);
  return null;
}
