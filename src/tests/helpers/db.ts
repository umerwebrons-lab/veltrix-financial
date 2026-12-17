import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import path from "node:path";
import * as schema from "@/db/schema";
import { setDb, type DB } from "@/db";

/**
 * Fresh in-memory Postgres (PGlite) with all migrations applied.
 * Installs it as the app-wide `db`, so server code under test uses it transparently.
 */
export async function createTestDb(): Promise<{ db: DB; client: PGlite }> {
  const client = new PGlite();
  const db = drizzle(client, { schema }) as unknown as DB;
  await migrate(db as never, { migrationsFolder: path.resolve(__dirname, "../../db/migrations") });
  setDb(db);
  return { db, client };
}
