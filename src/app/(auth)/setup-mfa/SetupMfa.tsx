"use client";
import { useActionState, useEffect, useState } from "react";
import { Field, Input, FormError, ButtonLink } from "@/components/ui/primitives";
import { confirmMfaAction, startMfaSetup } from "../actions";
import { RememberDevice } from "../RememberDevice";
import { SubmitButton } from "../SubmitButton";

export function SetupMfa({ alreadyEnabled }: { alreadyEnabled: boolean }) {
  const [setup, setSetup] = useState<{ secret: string; qrSvg: string } | { error: string } | null>(null);
  const [state, action] = useActionState(confirmMfaAction, undefined);

  // Don't start a new enrollment once MFA is on (the page re-renders after the session upgrade).
  useEffect(() => { if (!alreadyEnabled) startMfaSetup().then(setSetup); }, [alreadyEnabled]);

  if (state?.recoveryCodes) {
    return (
      <div className="flex flex-col gap-4">
        <p className="text-[13.5px] text-ink-2">Two-step verification is on. Save these recovery codes somewhere safe. Each one works once if you lose your phone. They won&apos;t be shown again.</p>
        <ul className="grid grid-cols-2 gap-x-6 gap-y-1.5 rounded-[var(--radius-control)] border border-line bg-canvas p-4 font-mono text-[13px]">
          {state.recoveryCodes.map((c) => <li key={c}>{c}</li>)}
        </ul>
        <ButtonLink href="/" className="w-full">Continue to Veltrix</ButtonLink>
      </div>
    );
  }
  if (alreadyEnabled) {
    return (
      <div className="flex flex-col gap-4">
        <p className="text-[13.5px] text-ink-2">Two-step verification is already on for your account.</p>
        <ButtonLink href="/" className="w-full">Continue to Veltrix</ButtonLink>
      </div>
    );
  }
  if (!setup) return <p className="text-[13.5px] text-muted">Preparing your setup key…</p>;
  if ("error" in setup) return <FormError message={setup.error} />;

  return (
    <form action={action} className="flex flex-col gap-5">
      <ol className="flex flex-col gap-4 text-[13.5px] text-ink-2">
        <li>
          <p>1. Scan this code with Google Authenticator, 1Password, Authy or a similar app.</p>
          <div className="mt-3 flex items-center gap-4">
            <div className="size-36 shrink-0 rounded-[var(--radius-control)] border border-line bg-white p-2.5 [&>svg]:size-full" dangerouslySetInnerHTML={{ __html: setup.qrSvg }} />
            <div className="min-w-0">
              <p className="text-[12.5px] text-muted">Can&apos;t scan? Enter this key:</p>
              <p className="mt-1 break-all font-mono text-[12.5px]">{setup.secret.match(/.{1,4}/g)?.join(" ")}</p>
            </div>
          </div>
        </li>
        <li>2. Enter the 6-digit code the app shows.</li>
      </ol>
      <FormError message={state?.error} />
      <Field label="Verification code" htmlFor="code">
        <Input id="code" name="code" inputMode="numeric" autoComplete="one-time-code" required maxLength={6} className="font-mono text-[16px] tracking-[0.3em]" />
      </Field>
      <RememberDevice />
      <SubmitButton pendingLabel="Turning on…">Turn on two-step verification</SubmitButton>
    </form>
  );
}
