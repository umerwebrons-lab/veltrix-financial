// Applies src/db/migrations to DATABASE_URL (dev: pglite-server; prod: Postgres).
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

async function main() {
  const url = process.env["DATABASE_URL"];
  if (!url) throw new Error("DATABASE_URL is not set");
  const client = postgres(url, { max: 1, prepare: process.env["DATABASE_PREPARE"] !== "false", fetch_types: process.env["DATABASE_PREPARE"] !== "false", onnotice: () => {} });
  await migrate(drizzle(client), { migrationsFolder: "src/db/migrations" });
  await client.end();
  console.log("Migrations applied.");
}
main().catch((e) => { console.error(e); process.exit(1); });
