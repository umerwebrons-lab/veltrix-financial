import type { Metadata } from "next";
import { getMailer } from "@/lib/mailer";
import { ButtonLink } from "@/components/ui/primitives";
import { AuthCard } from "../AuthCard";
import { ForgotForm } from "./ForgotForm";

export const metadata: Metadata = { title: "Forgot password" };

export default function ForgotPasswordPage() {
  if (!getMailer()) {
    return (
      <AuthCard title="Forgot your password?" description="This server can't send e-mail yet. Ask the person who runs it for a reset link.">
        <ButtonLink href="/login" variant="secondary" className="w-full">Back to sign in</ButtonLink>
      </AuthCard>
    );
  }
  return <AuthCard title="Forgot your password?" description="We'll e-mail you a link to choose a new one."><ForgotForm /></AuthCard>;
}
