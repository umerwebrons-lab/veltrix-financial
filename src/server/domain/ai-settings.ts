import { eq } from "drizzle-orm";
import { db } from "@/db";
import { aiSettings } from "@/db/schema";
import { writeAudit } from "@/lib/audit";
import { type Actor, DomainError, assertCan, auditActor } from "./common";

/** Cloudflare's free allocation is 10,000 neurons/day, so a higher limit would never be reachable for free. */
export const MAX_DAILY_NEURONS = 10_000;

export async function updateAiSettings(actor: Actor, input: { enabled: boolean; allowAdvancedEscalation: boolean; dailyNeuronLimit: number | null }): Promise<void> {
  assertCan(actor, "ai:manage");
  const n = input.dailyNeuronLimit;
  if (n == null || !Number.isInteger(n) || n < 0 || n > MAX_DAILY_NEURONS) throw new DomainError("invalid", `The daily limit must be a whole number from 0 to ${MAX_DAILY_NEURONS.toLocaleString("en-US")}.`);
  const org = actor.organizationId;
  const values = { enabled: input.enabled, allowAdvancedEscalation: input.allowAdvancedEscalation, dailyNeuronLimit: n, updatedAt: new Date() };
  await db.transaction(async (tx) => {
    const [before] = await tx.select().from(aiSettings).where(eq(aiSettings.organizationId, org)).for("update");
    await tx.insert(aiSettings).values({ organizationId: org, ...values }).onConflictDoUpdate({ target: aiSettings.organizationId, set: values });
    await writeAudit(tx, auditActor(actor), { action: "ai_settings.update", resourceType: "organization", resourceId: org,
      before: before && { enabled: before.enabled, allowAdvancedEscalation: before.allowAdvancedEscalation, dailyNeuronLimit: before.dailyNeuronLimit },
      after: { enabled: input.enabled, allowAdvancedEscalation: input.allowAdvancedEscalation, dailyNeuronLimit: n } });
  });
}
