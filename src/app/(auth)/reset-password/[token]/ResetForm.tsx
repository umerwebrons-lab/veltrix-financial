"use client";
import { useActionState } from "react";
import { Field, FormError, Input } from "@/components/ui/primitives";
import { resetPasswordAction } from "../../actions";
import { SubmitButton } from "../../SubmitButton";

export function ResetForm({ token }: { token: string }) {
  const [state, action] = useActionState(resetPasswordAction, undefined);
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="token" value={token} />
      <FormError message={state?.error} />
      <Field label="New password" htmlFor="password" hint="At least 12 characters, using three of: lowercase, uppercase, digits, symbols.">
        <Input id="password" name="password" type="password" autoComplete="new-password" required minLength={12} maxLength={256} autoFocus />
      </Field>
      <Field label="Confirm new password" htmlFor="confirm"><Input id="confirm" name="confirm" type="password" autoComplete="new-password" required maxLength={256} /></Field>
      <SubmitButton pendingLabel="Saving…">Change password</SubmitButton>
    </form>
  );
}
