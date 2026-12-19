import { NextResponse } from "next/server";
import { db } from "@/db";
import { sql } from "drizzle-orm";

export async function GET(): Promise<NextResponse> {
  const checks: Record<string, boolean> = {};

  try {
    await db.execute(sql`SELECT 1`);
    checks.db = true;
  } catch {
    checks.db = false;
  }

  // With JOBS_MODE=cron (docs/CPANEL.md) the jobs run from cron, so there's no queue to look for.
  if (process.env.JOBS_MODE !== "cron") try {
    // pg-boss stores its jobs in the pgboss schema
    const result = await db.execute(
      sql`SELECT 1 FROM information_schema.schemata WHERE schema_name = 'pgboss'`
    );
    checks.pgboss = (result as unknown[]).length > 0;
  } catch {
    checks.pgboss = false;
  }

  const ready = Object.values(checks).every(Boolean);

  return NextResponse.json(
    { ready, checks, timestamp: new Date().toISOString() },
    { status: ready ? 200 : 503 }
  );
}
