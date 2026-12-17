import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { currentSession } from "@/lib/auth/session";
import { AuthCard } from "../AuthCard";
import { LoginForm } from "./LoginForm";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage() {
  const s = await currentSession();
  if (s && !s.mfaPending) redirect("/");
  return (
    <AuthCard title="Sign in to Veltrix" description="Use the email address your invitation was sent to.">
      <LoginForm />
    </AuthCard>
  );
}
