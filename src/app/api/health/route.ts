import { NextResponse } from "next/server";
import { db } from "@/db";
import { sql } from "drizzle-orm";

const VERSION = process.env.npm_package_version ?? "0.1.0";

export async function GET(): Promise<NextResponse> {
  let dbStatus: "connected" | "error" = "error";
  try {
    await db.execute(sql`SELECT 1`);
    dbStatus = "connected";
  } catch {
    // DB unreachable
  }

  const body = {
    status: dbStatus === "connected" ? "ok" : "degraded",
    db: dbStatus,
    timestamp: new Date().toISOString(),
    version: VERSION,
    release: process.env.VELTRIX_RELEASE ?? null,
  };

  return NextResponse.json(body, {
    status: dbStatus === "connected" ? 200 : 503,
  });
}
