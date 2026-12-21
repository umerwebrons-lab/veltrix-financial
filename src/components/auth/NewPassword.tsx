"use client";
import { useEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { PasswordInput } from "./PasswordInput";

/** The same rule the server applies (passwordPolicyError), shown while typing. */
const KINDS: [RegExp, string][] = [[/[a-z]/, "lowercase"], [/[A-Z]/, "uppercase"], [/\d/, "digits"], [/[^A-Za-z0-9]/, "symbols"]];

export function NewPassword({ id = "password", name = "password", autoFocus }: { id?: string; name?: string; autoFocus?: boolean }) {
  const [value, setValue] = useState("");
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const form = ref.current?.form, clear = () => setValue("");
    form?.addEventListener("reset", clear);
    return () => form?.removeEventListener("reset", clear);
  }, []);
  const long = value.length >= 12, kinds = KINDS.filter(([re]) => re.test(value)).length, ok = long && kinds >= 3;
  const score = Math.min(4, (long ? 1 : 0) + Math.min(kinds, 3) - (value ? 0 : 0)) + (value.length >= 16 && ok ? 1 : 0);
  return (
    <div className="flex flex-col gap-2">
      <PasswordInput ref={ref} id={id} name={name} autoComplete="new-password" required minLength={12} maxLength={256} autoFocus={autoFocus}
        aria-describedby={`${id}-rules`} onChange={(e) => setValue(e.target.value)} />
      <div aria-hidden className="grid grid-cols-5 gap-1">
        {[0, 1, 2, 3, 4].map((i) => <span key={i} className={cn("h-1 rounded-full transition-colors duration-300", i < score ? (ok ? "bg-success" : "bg-warning") : "bg-line")} />)}
      </div>
      <ul id={`${id}-rules`} className="flex flex-col gap-1 text-[12.5px]">
        <Rule met={long}>At least 12 characters{value && !long ? ` (${12 - value.length} more)` : ""}</Rule>
        <Rule met={kinds >= 3}>Three of: lowercase, uppercase, digits, symbols{value ? ` (${kinds} of 4 used)` : ""}</Rule>
      </ul>
    </div>
  );
}

function Rule({ met, children }: { met: boolean; children: React.ReactNode }) {
  return (
    <li className={cn("flex items-center gap-1.5 transition-colors", met ? "text-success-ink" : "text-muted")}>
      <span className={cn("grid size-3.5 place-items-center rounded-full border transition-colors", met ? "border-success bg-success text-white" : "border-line")}>{met && <Check size={10} strokeWidth={3} aria-hidden />}</span>
      {children}<span className="sr-only">{met ? ", done" : ", not yet"}</span>
    </li>
  );
}
