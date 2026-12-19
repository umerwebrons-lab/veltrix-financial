/** Runs every background job once and exits: `npm run jobs:once`. For hosts that only offer cron, and for local use. */
import { deliverQueuedEmails } from "@/server/jobs/email";
import { dueRenewalRuns, runRenewals } from "@/server/jobs/renewals";
import { retryAwaitingBudget } from "@/server/extraction/pipeline";

async function main() {
  // --any-hour ignores the "mornings only" rule for reminders.
  const runs = await dueRenewalRuns(new Date(), { anyHour: process.argv.includes("--any-hour") });
  let failed = 0;
  for (const r of runs) await runRenewals(r.organizationId, r.date).catch(() => { failed++; });
  const email = await deliverQueuedEmails(500);
  const documents = await retryAwaitingBudget();
  console.log(JSON.stringify({ organizations: runs.length, failed, email, documents }));
  return failed ? 1 : 0;
}
main().then((code) => process.exit(code), (e) => { console.error(e); process.exit(1); });
