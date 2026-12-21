"use client";
import { useActionState } from "react";
import { Field, FormError, Input } from "@/components/ui/primitives";
import { resetPasswordAction } from "../../actions";
import { SubmitButton } from "../../SubmitButton";
import { NewPassword } from "@/components/auth/NewPassword";

export function ResetForm({ token }: { token: string }) {
  const [state, action] = useActionState(resetPasswordAction, undefined);
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="token" value={token} />
      <FormError message={state?.error} />
      <Field label="New password" htmlFor="password"><NewPassword autoFocus /></Field>
      <Field label="Confirm new password" htmlFor="confirm"><Input id="confirm" name="confirm" type="password" autoComplete="new-password" required maxLength={256} /></Field>
      <SubmitButton pendingLabel="Saving…">Change password</SubmitButton>
    </form>
  );
}
