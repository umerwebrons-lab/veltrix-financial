"use client";
import { useActionState } from "react";
import { Field, Input, FormError } from "@/components/ui/primitives";
import { mfaAction } from "../../actions";
import { RememberDevice } from "../../RememberDevice";
import { SubmitButton } from "../../SubmitButton";

export function MfaForm() {
  const [state, action] = useActionState(mfaAction, undefined);
  return (
    <form action={action} className="flex flex-col gap-4">
      <FormError message={state?.error} />
      <Field label="Verification code" htmlFor="code">
        <Input id="code" name="code" inputMode="numeric" autoComplete="one-time-code" required autoFocus
          className="font-mono text-[16px] tracking-[0.3em]" maxLength={11} />
      </Field>
      <RememberDevice />
      <SubmitButton pendingLabel="Verifying…">Verify</SubmitButton>
    </form>
  );
}
