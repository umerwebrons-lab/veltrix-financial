"use client";
import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button, Field, Input, Select } from "@/components/ui/primitives";
import { ActionForm } from "@/components/forms/ActionForm";
import type { ActionState } from "@/server/actions/runtime";

export function InviteForm({ action, roles }: { action: (s: ActionState, f: FormData) => Promise<ActionState>; roles: { value: string; label: string; help: string }[] }) {
  const [role, setRole] = useState(roles.find((r) => r.value === "viewer")?.value ?? roles[0]?.value ?? "");
  const [copied, setCopied] = useState(false);
  return (
    <ActionForm action={action} submitLabel="Create invitation" resetOnSuccess
      extra={(s) => typeof s?.data?.inviteUrl === "string" ? (
        <div className="rounded-[var(--radius-control)] border border-success/30 bg-success-soft p-3">
          <p className="text-[13px] font-medium text-success-ink">{s.data.emailed ? "E-mailed. If it doesn't arrive, send them this link yourself." : "Send this link to them."} It works once and expires in 7 days.</p>
          <div className="mt-2 flex gap-2">
            <Input readOnly value={s.data.inviteUrl} className="font-mono text-[12px]" onFocus={(e) => e.currentTarget.select()} aria-label="Invitation link" />
            <Button type="button" variant="secondary" onClick={async () => { await navigator.clipboard.writeText(String(s.data?.inviteUrl)); setCopied(true); setTimeout(() => setCopied(false), 2000); }}>
              {copied ? <Check className="size-4" /> : <Copy className="size-4" />}{copied ? "Copied" : "Copy"}
            </Button>
          </div>
        </div>
      ) : null}>
      <div className="grid gap-4 sm:grid-cols-[1fr_220px]">
        <Field label="Email" htmlFor="email"><Input id="email" name="email" type="email" required maxLength={254} autoComplete="off" /></Field>
        <Field label="Role" htmlFor="role">
          <Select id="role" name="role" value={role} onChange={(e) => setRole(e.target.value)}>
            {roles.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
          </Select>
        </Field>
      </div>
      <p className="-mt-2 text-[12.5px] text-muted">{roles.find((r) => r.value === role)?.help}</p>
    </ActionForm>
  );
}
