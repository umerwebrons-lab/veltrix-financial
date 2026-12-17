import type { Metadata } from "next";
import { getInvitation } from "@/lib/auth/service";
import { ROLE_LABELS } from "@/lib/rbac";
import { db } from "@/db";
import { users } from "@/db/schema";
import { eq } from "drizzle-orm";
import { ButtonLink } from "@/components/ui/primitives";
import { AuthCard } from "../../AuthCard";
import { AcceptInviteForm } from "./AcceptInviteForm";

export const metadata: Metadata = { title: "Accept invitation" };

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const inv = token.length <= 100 ? await getInvitation(token) : null;
  if (!inv) {
    return (
      <AuthCard title="This invitation can't be used" description="It has expired, was already accepted, or was replaced by a newer invitation. Ask your administrator to send a new one.">
        <ButtonLink href="/login" variant="secondary" className="w-full">Go to sign in</ButtonLink>
      </AuthCard>
    );
  }
  const [existing] = await db.select({ hasPassword: users.passwordHash }).from(users).where(eq(users.email, inv.email)).limit(1);
  return (
    <AuthCard title={`Join ${inv.organizationName}`} description={`You've been invited as ${ROLE_LABELS[inv.role]}.`}>
      <AcceptInviteForm token={token} email={inv.email} existingAccount={Boolean(existing?.hasPassword)} />
    </AuthCard>
  );
}
