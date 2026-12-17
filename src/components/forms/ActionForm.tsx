"use client";
import { useActionState, useEffect, useRef, useState, startTransition } from "react";
import { Button, FormError } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";
import type { ActionState } from "@/server/actions/runtime";

type Action = (state: ActionState, form: FormData) => Promise<ActionState>;

/**
 * Submits via onSubmit (not the form `action` prop), so React doesn't reset fields:
 * after a validation error the user keeps what they typed.
 */
export function ActionForm({
  action, children, submitLabel, pendingLabel, className, variant = "primary", resetOnSuccess = false,
  footer, onSuccess, submitClassName, extra,
}: {
  action: Action;
  children?: React.ReactNode;
  submitLabel: string;
  pendingLabel?: string;
  className?: string;
  variant?: "primary" | "secondary" | "danger" | "ghost";
  resetOnSuccess?: boolean;
  footer?: React.ReactNode;
  onSuccess?: (state: ActionState) => void;
  submitClassName?: string;
  /** Extra UI derived from the last result (client callers only). */
  extra?: (state: ActionState) => React.ReactNode;
}) {
  const [state, run, pending] = useActionState(action, undefined);
  const ref = useRef<HTMLFormElement>(null);
  const handled = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (!state?.at || state.at === handled.current) return;
    handled.current = state.at;
    if (state.ok) {
      if (resetOnSuccess) ref.current?.reset();
      onSuccess?.(state);
    }
  }, [state, resetOnSuccess, onSuccess]);

  return (
    <form
      ref={ref}
      className={cn("flex flex-col gap-4", className)}
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        startTransition(() => run(data));
      }}
    >
      <FormError message={state?.error} />
      {extra?.(state)}
      {children}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant={variant} disabled={pending} className={submitClassName}>
          {pending ? (pendingLabel ?? "Saving…") : submitLabel}
        </Button>
        {footer}
        {state?.ok && !pending && <span role="status" className="text-[13px] text-success-ink">{state.ok}</span>}
      </div>
    </form>
  );
}

/** A button that expands into a short confirmation form (optionally asking for a reason). */
export function ConfirmAction({
  action, label, confirmLabel, title, body, reason, variant = "secondary", danger = false, children,
}: {
  action: Action;
  label: string;
  confirmLabel?: string;
  title?: string;
  body?: string;
  reason?: { label: string; required?: boolean; placeholder?: string };
  variant?: "primary" | "secondary" | "ghost" | "danger";
  danger?: boolean;
  children?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  if (!open) {
    return <Button type="button" variant={variant} onClick={() => setOpen(true)}>{label}</Button>;
  }
  return (
    <div className="w-full rounded-[var(--radius-panel)] border border-line bg-canvas p-4 sm:max-w-md">
      {title && <p className="text-[14px] font-semibold">{title}</p>}
      {body && <p className="mt-1 text-[13px] text-muted">{body}</p>}
      <ActionForm
        action={action}
        submitLabel={confirmLabel ?? label}
        variant={danger ? "danger" : "primary"}
        className="mt-3"
        onSuccess={() => setOpen(false)}
        footer={<Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>}
      >
        {children}
        {reason && (
          <label className="flex flex-col gap-1.5 text-[13px] font-medium text-ink-2">
            {reason.label}
            <textarea name="reason" required={reason.required} maxLength={500} placeholder={reason.placeholder}
              className="min-h-16 rounded-[var(--radius-control)] border border-line bg-surface px-3 py-2 text-[13.5px] font-normal text-ink focus:border-primary focus:outline-none focus:ring-3 focus:ring-primary/15" />
          </label>
        )}
      </ActionForm>
    </div>
  );
}
