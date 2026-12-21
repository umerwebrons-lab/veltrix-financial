"use client";
import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { ActionForm } from "@/components/forms/ActionForm";
import { CodeInput } from "@/components/auth/CodeInput";
import { Button, Field } from "@/components/ui/primitives";
import type { ActionState } from "@/server/actions/runtime";

export function RecoveryCodes({ action }: { action: (s: ActionState, f: FormData) => Promise<ActionState> }) {
  const [copied, setCopied] = useState(false);
  return (
    <ActionForm action={action} submitLabel="Make new recovery codes" variant="secondary" resetOnSuccess className="p-5"
      extra={(s) => Array.isArray(s?.data?.codes) ? (
        <div className="pop rounded-[var(--radius-control)] border border-success/30 bg-success-soft p-4">
          <p className="text-[13px] font-medium text-success-ink">Save these now. They won&apos;t be shown again, and each works once.</p>
          <ul className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1 font-mono text-[13px]">{(s.data.codes as string[]).map((c) => <li key={c}>{c}</li>)}</ul>
          <Button type="button" variant="secondary" className="mt-3" onClick={async () => { await navigator.clipboard.writeText((s.data!.codes as string[]).join("\n")); setCopied(true); setTimeout(() => setCopied(false), 2000); }}>
            {copied ? <Check className="size-4" /> : <Copy className="size-4" />}{copied ? "Copied" : "Copy all"}
          </Button>
        </div>
      ) : null}>
      <Field label="Code from your authenticator app" htmlFor="renew-code"><CodeInput id="renew-code" /></Field>
    </ActionForm>
  );
}
