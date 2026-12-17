import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

export type DB = PostgresJsDatabase<typeof schema>;
/** Transaction handle type accepted by helpers that run inside db.transaction(). */
export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
export type DbOrTx = DB | Tx;

type Holder = { db?: DB; client?: ReturnType<typeof postgres> };
const g = globalThis as unknown as { __veltrixDb?: Holder };
const holder: Holder = (g.__veltrixDb ??= {});

function connect(): DB {
  const url = process.env["DATABASE_URL"];
  if (!url) throw new Error("DATABASE_URL is not set");
  // DATABASE_PREPARE=false marks the local pglite-server (see .env.example).
  const devPglite = process.env["DATABASE_PREPARE"] === "false";
  holder.client = postgres(url, {
    max: Number(process.env["DATABASE_POOL_MAX"] ?? 10),
    prepare: !devPglite,
    // Custom-type discovery runs an extra catalog query on first use, which pglite-server's multiplexer mishandles.
    fetch_types: !devPglite,
  });
  return drizzle(holder.client, { schema });
}

/**
 * Lazily-connected database. Production/dev use postgres.js; tests swap in an
 * in-process PGlite instance via `setDb()` (see src/tests/helpers/db.ts).
 */
export const db: DB = new Proxy({} as DB, {
  get(_t, prop) {
    holder.db ??= connect();
    const value = Reflect.get(holder.db as object, prop);
    return typeof value === "function" ? value.bind(holder.db) : value;
  },
});

export function setDb(instance: DB): void {
  holder.db = instance;
}

export { schema };
