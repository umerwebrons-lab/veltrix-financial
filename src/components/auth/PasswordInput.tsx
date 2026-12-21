"use client";
import { forwardRef, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { Input } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";

/** A password field you can reveal, which also says when Caps Lock is on. */
export const PasswordInput = forwardRef<HTMLInputElement, Omit<React.InputHTMLAttributes<HTMLInputElement>, "type">>(({ className, onKeyUp, onBlur, ...p }, ref) => {
  const [shown, setShown] = useState(false);
  const [caps, setCaps] = useState(false);
  return (
    <div>
      <div className="relative">
        <Input ref={ref} type={shown ? "text" : "password"} className={cn("pr-10", className)} spellCheck={false} autoCapitalize="off"
          onKeyUp={(e) => { setCaps(e.getModifierState("CapsLock")); onKeyUp?.(e); }} onBlur={(e) => { setCaps(false); onBlur?.(e); }} {...p} />
        <button type="button" onClick={() => setShown((v) => !v)} aria-pressed={shown} aria-controls={p.id} aria-label={shown ? "Hide characters" : "Show characters"}
          className="absolute inset-y-0 right-0 grid w-10 place-items-center rounded-r-[var(--radius-control)] text-faint transition-colors hover:text-ink-2">
          {shown ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
        </button>
      </div>
      {caps && <p className="pop mt-1.5 text-[12.5px] text-warning-ink" role="status">Caps Lock is on.</p>}
    </div>
  );
});
PasswordInput.displayName = "PasswordInput";
