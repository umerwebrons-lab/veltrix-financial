import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { currentSession } from "@/lib/auth/session";
import { AuthCard } from "../AuthCard";
import { SetupMfa } from "./SetupMfa";

export const metadata: Metadata = { title: "Set up two-step verification" };

export default async function SetupMfaPage() {
  const s = await currentSession();
  if (!s) redirect("/login");
  if (s.mfaEnabled && s.mfaPending) redirect("/login/mfa");
  return (
    <AuthCard title="Set up two-step verification" description="Your organization requires an authenticator app for every sign-in. This protects invoices and payment records if a password leaks.">
      <SetupMfa alreadyEnabled={s.mfaEnabled} />
    </AuthCard>
  );
}
