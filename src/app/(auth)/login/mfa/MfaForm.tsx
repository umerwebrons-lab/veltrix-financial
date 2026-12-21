"use client";
import { useActionState, useState } from "react";
import { Field, Input, FormError } from "@/components/ui/primitives";
import { CodeInput } from "@/components/auth/CodeInput";
import { mfaAction } from "../../actions";
import { RememberDevice } from "../../RememberDevice";
import { SubmitButton } from "../../SubmitButton";

export function MfaForm() {
  const [state, action] = useActionState(mfaAction, undefined);
  const [recovery, setRecovery] = useState(false);
  return (
    <form action={action} className="flex flex-col gap-4">
      <FormError message={state?.error} />
      {recovery ? (
        <Field label="Recovery code" htmlFor="recovery" hint="One of the codes you saved when you set up two-step verification, like abcde-12345. Each works once.">
          <Input id="recovery" name="code" autoComplete="off" spellCheck={false} required autoFocus maxLength={11} className="font-mono tracking-wider" />
        </Field>
      ) : (
        <Field label="Verification code" htmlFor="code"><CodeInput autoFocus /></Field>
      )}
      <button type="button" onClick={() => setRecovery((r) => !r)} className="-mt-1 self-start text-[13px] font-medium text-primary hover:underline">
        {recovery ? "Use the code from my app" : "Lost your phone? Use a recovery code"}
      </button>
      <RememberDevice />
      <SubmitButton pendingLabel="Verifying…">Verify</SubmitButton>
    </form>
  );
}
