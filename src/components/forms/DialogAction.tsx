"use client";
import { useId, useRef } from "react";
import { Button } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";
import type { ActionState } from "@/server/actions/runtime";
import { ActionForm } from "./ActionForm";

/** A button that opens a small dialog with a form. For rows in tables, where there's no room to expand in place. */
export function DialogAction({ action, trigger, triggerLabel, triggerClassName, title, body, confirmLabel, pendingLabel, danger = false, children }: {
  action: (state: ActionState, form: FormData) => Promise<ActionState>;
  trigger: React.ReactNode;
  /** Accessible name, needed when the trigger is only an icon. */
  triggerLabel?: string;
  triggerClassName?: string;
  title: string;
  body?: string;
  confirmLabel: string;
  pendingLabel?: string;
  danger?: boolean;
  children?: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  return (
    <>
      <button type="button" aria-label={triggerLabel} title={triggerLabel} onClick={() => ref.current?.showModal()}
        className={cn("inline-grid h-8 min-w-8 place-items-center rounded-[var(--radius-control)] px-1.5 text-[13px] font-medium text-ink-2 hover:bg-wash", triggerClassName)}>{trigger}</button>
      <dialog ref={ref} aria-labelledby={titleId} onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}
        className="m-auto w-[min(26rem,calc(100vw-2rem))] rounded-[var(--radius-panel)] border border-line bg-surface p-0 text-left whitespace-normal text-ink shadow-[var(--shadow-pop)] backdrop:bg-ink/30">
        <div className="p-5">
          <h2 id={titleId} className="text-[16px] font-bold break-words">{title}</h2>
          {body && <p className="mt-1 text-[13.5px] text-muted">{body}</p>}
          <ActionForm action={action} submitLabel={confirmLabel} pendingLabel={pendingLabel} variant={danger ? "danger" : "primary"} className="mt-4" onSuccess={() => ref.current?.close()}
            footer={<Button type="button" variant="ghost" onClick={() => ref.current?.close()}>Cancel</Button>}>
            {children}
          </ActionForm>
        </div>
      </dialog>
    </>
  );
}
