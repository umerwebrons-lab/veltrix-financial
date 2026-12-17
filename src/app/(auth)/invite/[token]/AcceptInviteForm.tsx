"use client";
import { useActionState } from "react";
import { Field, Input, FormError } from "@/components/ui/primitives";
import { acceptInviteAction } from "../../actions";
import { SubmitButton } from "../../SubmitButton";

export function AcceptInviteForm({ token, email, existingAccount }: { token: string; email: string; existingAccount: boolean }) {
  const [state, action] = useActionState(acceptInviteAction, undefined);
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="token" value={token} />
      <FormError message={state?.error} />
      <Field label="Email" htmlFor="email"><Input id="email" value={email} readOnly disabled autoComplete="username" /></Field>
      {existingAccount ? (
        <Field label="Your current Veltrix password" htmlFor="password" hint="You already have a Veltrix account. Confirm it's you to join this organization.">
          <Input id="password" name="password" type="password" autoComplete="current-password" required />
        </Field>
      ) : (
        <>
          <Field label="Full name" htmlFor="name"><Input id="name" name="name" autoComplete="name" required maxLength={120} /></Field>
          <Field label="Password" htmlFor="password" hint="At least 12 characters, using three of: lowercase, uppercase, digits, symbols.">
            <Input id="password" name="password" type="password" autoComplete="new-password" required minLength={12} />
          </Field>
          <Field label="Confirm password" htmlFor="confirm"><Input id="confirm" name="confirm" type="password" autoComplete="new-password" required /></Field>
        </>
      )}
      <SubmitButton pendingLabel="Joining…">Accept invitation</SubmitButton>
    </form>
  );
}
