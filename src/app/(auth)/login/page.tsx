import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { currentSession } from "@/lib/auth/session";
import { AuthCard } from "../AuthCard";
import { LoginForm } from "./LoginForm";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ reset?: string }> }) {
  const s = await currentSession();
  if (s && !s.mfaPending) redirect("/");
  return (
    <AuthCard title="Sign in to Veltrix" description="Use the email address your invitation was sent to.">
      {(await searchParams).reset === "done" && <p role="status" className="mb-4 rounded-[var(--radius-control)] bg-success-soft px-3 py-2.5 text-[13px] text-success-ink">Password changed. Sign in with the new one.</p>}
      <LoginForm />
    </AuthCard>
  );
}
