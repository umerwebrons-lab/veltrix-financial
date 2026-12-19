/**
 * Local development database: `npm run dev:db`. Embedded Postgres (PGlite) over TCP, on this machine only.
 *
 * PGlite has a single session. pglite-socket queues each protocol message separately and only keeps clients apart inside
 * transactions, so the app and the worker could end up running each other's half-sent query. This wrapper also holds the
 * session from the first message of a parameterized query until its Sync.
 */
import { mkdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

// Parse, Bind, Describe, Execute, Close, Flush: more messages of the same query follow.
const UNFINISHED = new Set([..."PBDECH"].map((c) => c.charCodeAt(0)));

export function oneQueryAtATime(db: PGlite): PGlite {
  let unfinished = false;
  return new Proxy(db, {
    get(target, prop) {
      // The socket server asks this to decide whether another client may go next.
      if (prop === "isInTransaction") return () => unfinished || target.isInTransaction();
      if (prop === "execProtocolRawStream") {
        return (message: Uint8Array, options: Parameters<PGlite["execProtocolRawStream"]>[1]) => {
          unfinished = UNFINISHED.has(message[0]!);
          return target.execProtocolRawStream(message, options);
        };
      }
      // Called when a client disconnects halfway.
      if (prop === "exec") return (...args: Parameters<PGlite["exec"]>) => { unfinished = false; return target.exec(...args); };
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

export async function startDevDb(options: { dataDir?: string; port: number }) {
  const db = new PGlite(options.dataDir);
  await db.waitReady;
  const server = new PGLiteSocketServer({ db: oneQueryAtATime(db), host: "127.0.0.1", port: options.port, maxConnections: 10 });
  await server.start();
  return { db, close: async () => { await server.stop(); await db.close(); } };
}

async function main() {
  const port = Number(process.env["DEV_DB_PORT"] ?? 54329);
  mkdirSync(".data", { recursive: true });
  const { close } = await startDevDb({ dataDir: "./.data/pglite", port });
  console.log(`Development database ready on 127.0.0.1:${port}`);
  const stop = () => void close().finally(() => process.exit(0));
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("scripts/dev-db.ts")) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
