import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { currentSession } from "@/lib/auth/session";
import { AuthCard } from "../../AuthCard";
import { MfaForm } from "./MfaForm";

export const metadata: Metadata = { title: "Verify sign-in" };

export default async function MfaPage() {
  const s = await currentSession();
  if (!s) redirect("/login");
  if (!s.mfaPending) redirect("/");
  if (!s.mfaEnabled) redirect("/setup-mfa");
  return (
    <AuthCard title="Enter your verification code" description="Open your authenticator app and enter the 6-digit code for Veltrix. You can also use a recovery code.">
      <MfaForm />
    </AuthCard>
  );
}
