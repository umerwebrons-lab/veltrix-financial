"use client";
import { useActionState } from "react";
import Link from "next/link";
import { Field, Input, FormError } from "@/components/ui/primitives";
import { loginAction } from "../actions";
import { SubmitButton } from "../SubmitButton";
import { PasswordInput } from "@/components/auth/PasswordInput";

export function LoginForm() {
  const [state, action] = useActionState(loginAction, undefined);
  return (
    <form action={action} className="flex flex-col gap-4">
      <FormError message={state?.error} />
      <Field label="Work email" htmlFor="email">
        <Input id="email" name="email" type="email" autoComplete="username" required autoFocus={!state?.email} defaultValue={state?.email} key={state?.email ?? ""} />
      </Field>
      <Field label="Password" htmlFor="password">
        <PasswordInput id="password" name="password" autoComplete="current-password" required autoFocus={Boolean(state?.email)} />
      </Field>
      <SubmitButton pendingLabel="Signing in…">Sign in</SubmitButton>
      <Link href="/forgot-password" className="self-center text-[13px] font-medium text-primary hover:underline">Forgot your password?</Link>
    </form>
  );
}
