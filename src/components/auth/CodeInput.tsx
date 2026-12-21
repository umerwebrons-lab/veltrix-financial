"use client";
import { useState } from "react";
import { cn } from "@/lib/utils";

/** Six boxes for an authenticator code. One real input underneath, so pasting, autofill and screen readers work as usual. */
export function CodeInput({ id = "code", name = "code", autoFocus }: { id?: string; name?: string; autoFocus?: boolean }) {
  const [value, setValue] = useState("");
  const [focused, setFocused] = useState(false);
  return (
    <div className="relative">
      <input id={id} name={name} value={value} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required autoFocus={autoFocus}
        onChange={(e) => setValue(e.target.value.replace(/\D/g, "").slice(0, 6))} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        className="absolute inset-0 z-10 w-full cursor-text opacity-0" />
      <div aria-hidden className="grid grid-cols-6 gap-2">
        {Array.from({ length: 6 }, (_, i) => {
          const active = focused && (i === value.length || (i === 5 && value.length === 6));
          return (
            <span key={i} className={cn("grid h-12 place-items-center rounded-[8px] border bg-surface font-mono text-[20px] font-medium transition-[border-color,box-shadow,transform] duration-150",
              active ? "border-primary shadow-[0_0_0_3px_rgb(79_70_229/0.15)]" : value[i] ? "border-faint" : "border-line", value[i] && "pop")}>
              {value[i] ?? (active ? <span className="h-5 w-px animate-pulse bg-primary" /> : "")}
            </span>
          );
        })}
      </div>
    </div>
  );
}
