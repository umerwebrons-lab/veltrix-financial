import "server-only";
import { and, desc, eq, gte, sql } from "drizzle-orm";
import { db } from "@/db";
import { aiUsageEvents, documents, documentExtractions, extractionFields } from "@/db/schema";
import { getAiProvider, getOrgAiSettings, neuronsUsedToday } from "@/server/extraction/ai";

/** Usage for one organization only. Account-wide consumption is never shown: it would reveal other organizations' activity. */
export async function getAiUsage(org: string) {
  const provider = getAiProvider();
  const since = new Date(Date.now() - 30 * 86_400_000);
  const [settings, today, stages, accuracy, events] = await Promise.all([
    getOrgAiSettings(org),
    neuronsUsedToday("cloudflare", org),
    db.select({ stage: documentExtractions.finalStage, n: sql<number>`count(*)`.mapWith(Number) }).from(documentExtractions)
      .where(and(eq(documentExtractions.organizationId, org), gte(documentExtractions.createdAt, since))).groupBy(documentExtractions.finalStage),
    // Accuracy is only known for documents a person has confirmed.
    db.select({
      confirmed: sql<number>`count(*) filter (where ${extractionFields.value} is not null)`.mapWith(Number),
      corrected: sql<number>`count(*) filter (where ${extractionFields.value} is not null and ${extractionFields.correctedAt} is not null)`.mapWith(Number),
    }).from(extractionFields)
      .innerJoin(documentExtractions, eq(documentExtractions.id, extractionFields.extractionId))
      .innerJoin(documents, eq(documents.id, documentExtractions.documentId))
      .where(and(eq(extractionFields.organizationId, org), eq(documents.status, "linked"), gte(documentExtractions.createdAt, since),
        sql`"document_extractions"."id" = (SELECT e.id FROM document_extractions e WHERE e.document_id = "documents"."id" ORDER BY e.created_at DESC LIMIT 1)`)),
    db.select({
      id: aiUsageEvents.id, createdAt: aiUsageEvents.createdAt, model: aiUsageEvents.model, taskType: aiUsageEvents.taskType, status: aiUsageEvents.status,
      neurons: aiUsageEvents.neurons, durationMs: aiUsageEvents.durationMs, failureReason: aiUsageEvents.failureReason,
      documentId: aiUsageEvents.documentId, filename: documents.originalFilename,
    }).from(aiUsageEvents).leftJoin(documents, eq(documents.id, aiUsageEvents.documentId))
      .where(eq(aiUsageEvents.organizationId, org)).orderBy(desc(aiUsageEvents.createdAt)).limit(50),
  ]);
  return { provider: provider?.name ?? null, settings, today, stages, accuracy: accuracy[0] ?? { confirmed: 0, corrected: 0 }, events };
}
