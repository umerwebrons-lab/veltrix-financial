import { and, eq, lt, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { jobRuns } from "@/db/schema";
import { log } from "@/lib/logger";

export const MAX_ATTEMPTS = 5;
/** A run still marked "running" after this long belonged to a worker that died. */
const ABANDONED_AFTER_MS = 15 * 60_000;

export type RunOutcome = "done" | "skipped";

/**
 * Runs a job at most once to success per run key, and keeps a record of it. Concurrent or repeated
 * calls are skipped. A failure is recorded and rethrown so the queue retries; after MAX_ATTEMPTS it stays failed.
 */
export async function runJob(
  jobName: string, runKey: string, fn: () => Promise<Record<string, unknown>>, onGivingUp?: (error: string) => Promise<void>,
): Promise<RunOutcome> {
  const [claim] = await db.insert(jobRuns).values({ jobName, runKey }).onConflictDoUpdate({
    target: [jobRuns.jobName, jobRuns.runKey],
    set: { status: "running", attempts: sql`${jobRuns.attempts} + 1`, startedAt: new Date(), finishedAt: null, error: null },
    setWhere: and(lt(jobRuns.attempts, MAX_ATTEMPTS), or(
      eq(jobRuns.status, "failed"),
      and(eq(jobRuns.status, "running"), lt(jobRuns.startedAt, new Date(Date.now() - ABANDONED_AFTER_MS))),
    )),
  }).returning();
  if (!claim) return "skipped";
  const started = Date.now();
  try {
    const stats = await fn();
    await db.update(jobRuns).set({ status: "succeeded", finishedAt: new Date(), stats }).where(eq(jobRuns.id, claim.id));
    log.info("job.succeeded", { job: jobName, run_key: runKey, attempt: claim.attempts, duration_ms: Date.now() - started, ...stats });
    return "done";
  } catch (e) {
    const error = (e instanceof Error ? e.message : String(e)).slice(0, 1000);
    await db.update(jobRuns).set({ status: "failed", finishedAt: new Date(), error }).where(eq(jobRuns.id, claim.id));
    log.error("job.failed", { job: jobName, run_key: runKey, attempt: claim.attempts, error });
    if (claim.attempts >= MAX_ATTEMPTS) await onGivingUp?.(error);
    throw e;
  }
}
