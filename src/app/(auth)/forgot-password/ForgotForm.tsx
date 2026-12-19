"use client";
import { useActionState } from "react";
import { ButtonLink, Field, FormError, Input } from "@/components/ui/primitives";
import { forgotPasswordAction } from "../actions";
import { SubmitButton } from "../SubmitButton";

export function ForgotForm() {
  const [state, action] = useActionState(forgotPasswordAction, undefined);
  if (state?.sentTo) {
    return (
      <div className="flex flex-col gap-4">
        <p role="status" className="text-[13.5px]">If <strong className="break-words">{state.sentTo}</strong> has an account, a link is on its way. It works for one hour. Check your spam folder if you don&apos;t see it.</p>
        <ButtonLink href="/login" variant="secondary" className="w-full">Back to sign in</ButtonLink>
      </div>
    );
  }
  return (
    <form action={action} className="flex flex-col gap-4">
      <FormError message={state?.error} />
      <Field label="Work email" htmlFor="email"><Input id="email" name="email" type="email" autoComplete="username" required autoFocus maxLength={254} defaultValue={state?.email} key={state?.email ?? ""} /></Field>
      <SubmitButton pendingLabel="Sending…">Send link</SubmitButton>
      <ButtonLink href="/login" variant="ghost" className="w-full">Back to sign in</ButtonLink>
    </form>
  );
}
