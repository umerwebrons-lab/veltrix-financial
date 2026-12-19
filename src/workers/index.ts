/**
 * Background worker: `npm run worker`. Queues and cron live in Postgres (pg-boss), so nothing is lost on restart.
 * The jobs themselves are in src/server/jobs and are idempotent; this file only decides when they run.
 */
import postgres from "postgres";
import { PgBoss, type ConstructorOptions } from "pg-boss";
import { log } from "@/lib/logger";
import { deliverQueuedEmails } from "@/server/jobs/email";
import { dueRenewalRuns, RENEWALS_JOB, renewalRunKey, runRenewals } from "@/server/jobs/renewals";
import { MAX_ATTEMPTS } from "@/server/jobs/runner";
import { retryAwaitingBudget } from "@/server/extraction/pipeline";

const TICK = "veltrix.tick", EMAIL = "notifications.email", DOCUMENTS = "documents.retry";
type RenewalJob = { organizationId: string; date: string };

function bossOptions(): { options: ConstructorOptions; close: () => Promise<void> } {
  const url = process.env["DATABASE_URL"];
  if (!url) throw new Error("DATABASE_URL is not set");
  if (process.env["DATABASE_PREPARE"] !== "false") return { options: { connectionString: url, max: 4 }, close: async () => {} };
  // Local development: the embedded database has one connection and no prepared statements.
  const sql = postgres(url, { max: 1, prepare: false, fetch_types: false, onnotice: () => {} });
  const db = {
    async executeSql(text: string, values?: unknown[]) {
      const r = values?.length ? await sql.unsafe(text, values.map((v) => v ?? null) as never[]) : await sql.unsafe(text);
      return { rows: (Array.isArray(r[0]) ? (r as unknown as unknown[][]).flat() : [...r]) as never[] };
    },
  };
  return { options: { db } as ConstructorOptions, close: () => sql.end({ timeout: 5 }) };
}

async function main() {
  const { options, close } = bossOptions();
  const boss = new PgBoss(options);
  boss.on("error", (e) => log.error("worker.queue_error", { error: (e as Error).message }));
  await boss.start();

  const quick = { policy: "exclusive", retryLimit: 0, expireInSeconds: 600 } as const;
  await boss.createQueue(TICK, quick);
  await boss.createQueue(EMAIL, quick);
  await boss.createQueue(DOCUMENTS, quick);
  // One job per organization at a time; attempts are capped in job_runs as well, so ticks can't restart a job that gave up.
  await boss.createQueue(RENEWALS_JOB, { policy: "exclusive", retryLimit: MAX_ATTEMPTS - 1, retryDelay: 60, retryBackoff: true, expireInSeconds: 900 });

  await boss.work(TICK, async () => {
    for (const r of await dueRenewalRuns()) await boss.send(RENEWALS_JOB, r, { singletonKey: renewalRunKey(r.organizationId, r.date) });
  });
  await boss.work<RenewalJob>(RENEWALS_JOB, { batchSize: 1 }, async ([job]) => { await runRenewals(job!.data.organizationId, job!.data.date); });
  await boss.work(EMAIL, async () => { await deliverQueuedEmails(); });
  await boss.work(DOCUMENTS, async () => { await retryAwaitingBudget(); });

  await boss.schedule(TICK, "*/10 * * * *");
  await boss.schedule(EMAIL, "* * * * *");
  await boss.schedule(DOCUMENTS, "15 * * * *");
  await boss.send(TICK, {}); // catch up right away after downtime
  log.info("worker.started");

  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    await boss.stop({ graceful: true, timeout: 30_000 });
    await close();
    log.info("worker.stopped");
    process.exit(0);
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}

main().catch((e) => { log.error("worker.crashed", { error: e instanceof Error ? e.message : String(e) }); process.exit(1); });
