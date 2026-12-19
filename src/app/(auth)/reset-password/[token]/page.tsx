import type { Metadata } from "next";
import { isResetTokenValid } from "@/lib/auth/service";
import { ButtonLink } from "@/components/ui/primitives";
import { AuthCard } from "../../AuthCard";
import { ResetForm } from "./ResetForm";

export const metadata: Metadata = { title: "Choose a new password", referrer: "no-referrer" };

export default async function ResetPasswordPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!(await isResetTokenValid(token))) {
    return (
      <AuthCard title="This link can't be used" description="It has expired or was already used. Ask for a new one.">
        <ButtonLink href="/forgot-password" className="w-full">Ask for a new link</ButtonLink>
      </AuthCard>
    );
  }
  return <AuthCard title="Choose a new password" description="You'll be signed out everywhere, then sign in with the new one."><ResetForm token={token} /></AuthCard>;
}
