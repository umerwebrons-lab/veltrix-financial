import { afterAll, beforeAll, describe, expect, it } from "vitest";
import postgres from "postgres";
import { startDevDb } from "../../../scripts/dev-db";

const PORT = 54391;
const connect = () => postgres(`postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`, { max: 1, prepare: false, fetch_types: false });

describe("development database", () => {
  let server: Awaited<ReturnType<typeof startDevDb>>;
  beforeAll(async () => { server = await startDevDb({ port: PORT }); }, 60_000);
  afterAll(async () => { await server.close(); });

  it("keeps parameterized queries from the app and the worker apart", async () => {
    const app = connect(), worker = connect();
    await Promise.all([app`select 1`, worker`select 1`]); // both connected before they compete
    const run = async (n: number, query: (i: number) => Promise<unknown>) => { const out = []; for (let i = 0; i < n; i++) out.push(await query(i)); return out; };
    const [numbers, names] = await Promise.all([
      run(40, async (i) => (await app.unsafe("select $1::int + $2::int as n", [i, 1]))[0]!["n"]),
      run(40, async (i) => (await worker.unsafe("select $1::text as a, $2::int as b, $3::text as c", [`w${i}`, i, "x"]))[0]!["a"]),
    ]);
    expect(numbers).toEqual(Array.from({ length: 40 }, (_, i) => i + 1));
    expect(names).toEqual(Array.from({ length: 40 }, (_, i) => `w${i}`));
    await Promise.all([app.end(), worker.end()]);
  }, 30_000);

  it("carries on after a failed query and after a client drops out", async () => {
    const app = connect(), worker = connect();
    await expect(worker.unsafe("select $1::int / 0", [1])).rejects.toThrow(/division by zero/);
    expect((await app.unsafe("select $1::int as n", [7]))[0]!["n"]).toBe(7);
    await worker.end({ timeout: 0 });
    expect((await app.unsafe("select $1::int as n", [8]))[0]!["n"]).toBe(8);
    await app.end();
  }, 30_000);
});
