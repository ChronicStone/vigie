import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { handleApp } from "../../server/app.ts";
import { type Reading, reading } from "../../server/access/reading.ts";
import { whileAsked } from "../../server/access/asking.ts";
import { route } from "../../server/api/http.ts";
import { keep } from "../../server/api/keep.ts";
import { config } from "../../server/config.ts";
import { type ClickHouseError, exec, query, readsNow } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";
import { startAccounts } from "../support/new-server.ts";

/** Pages that open and leave, against a real ClickHouse that takes 16 queries at once. */
const CH = process.env.CLICKHOUSE_URL;
const who = { "x-clickhouse-user": process.env.CLICKHOUSE_USER ?? "default", "x-clickhouse-key": process.env.CLICKHOUSE_PASSWORD ?? "" };
const shop: Reading = { project: { id: "default", dataKey: "" }, environments: null, people: "shown" };
const direct = (sql: string) => fetch(CH!, { method: "POST", headers: who, body: sql });
/** Takes `seconds`, and says which one it is. */
const slow = (name: string, seconds: number) => `SELECT '${name}' AS name, sum(sleepEachRow(0.1)) AS s FROM numbers(${Math.round(seconds * 10)}) SETTINGS max_block_size = 1`;
const inStore = async (name: string) => Number(await (await direct(`SELECT count() FROM system.processes WHERE query LIKE '%''${name}%' AND query NOT LIKE '%system.processes%'`)).text());
const until = async (test: () => Promise<boolean>, ms = 5_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(50)) if (await test()) return true;
  return false;
};

/** What the read of a page takes that nobody stops. */
const LONG = 12_000;
let app: ReturnType<typeof Bun.serve>;
beforeAll(async () => {
  if (!CH) return;
  await startAccounts();
  await migrate();
  app = Bun.serve({ port: 0, hostname: "127.0.0.1", idleTimeout: 60, fetch: (request) => handleApp(request) });
  route("GET", "/api/test-slow", "telemetry:read", ({ url }) => query(slow(url.searchParams.get("name")!, LONG / 1_000)));
}, 60_000);
afterAll(async () => {
  if (!CH) return;
  await app.stop(true);
  await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false });
});

describe.skipIf(!CH)("reads", () => {
  test("sixty at once all get an answer from a store that takes 16", async () => {
    const all = await reading(shop, () => Promise.all(Array.from({ length: 60 }, (_, i) => query<{ name: string }>(slow(`many-${i}`, 0.2)))));
    expect(all.map(([row]) => row!.name)).toEqual(Array.from({ length: 60 }, (_, i) => `many-${i}`));
    expect(readsNow()).toEqual({ running: 0, waiting: 0 });
  }, 20_000);

  test("the same read asked by five pages runs once, and each gets rows of its own", async () => {
    const five = Array.from({ length: 5 }, () => reading(shop, () => query<{ name: string }>(slow("same", 1))));
    expect(await until(async () => (await inStore("same")) > 0)).toBe(true);
    expect(await inStore("same")).toBe(1);
    const answers = await Promise.all(five);
    answers[0]![0]!.name = "changed";
    expect(answers[1]![0]!.name).toBe("same");
    // Someone who reads less never shares with someone who reads more.
    const [all, none] = await Promise.all([reading("everything", () => query("SELECT count() AS n FROM logs")), reading("nothing", () => query("SELECT count() AS n FROM logs"))]);
    expect([all, none]).toEqual([[{ n: 0 }], [{ n: 0 }]]);
  }, 20_000);

  /** What is kept for many, as a page asks it that can leave. */
  const asks = (name: string, seconds: number, timeout = 15) => {
    const page = new AbortController();
    const answer = whileAsked({ id: crypto.randomUUID(), ip: null, userAgent: null, left: page.signal }, () => reading(shop, () => keep(name, 60_000, () => query<{ name: string }>(slow(name, seconds), { timeout }))));
    return { page, answer: answer.then(([row]) => row?.name, (error: Error) => error.message) };
  };
  test("what is kept for many goes on when the first page that asked leaves", async () => {
    const [first, second] = [asks("shared", 1), asks("shared", 1)];
    expect(await until(async () => (await inStore("shared")) === 1)).toBe(true);
    first.page.abort();
    expect(await second.answer).toBe("shared");
    expect(await asks("shared", 1).answer).toBe("shared");
  }, 20_000);
  test("and when nobody waits for it any more, the store ends it at its own limit", async () => {
    const only = asks("endless", LONG / 1_000, 1);
    expect(await until(async () => (await inStore("endless")) === 1)).toBe(true);
    const began = performance.now();
    only.page.abort();
    expect(await until(async () => (await inStore("endless")) === 0)).toBe(true);
    expect(performance.now() - began).toBeLessThan(4_000);
    expect(await only.answer).toContain("reads too much at once");
    expect(await until(async () => readsNow().running === 0)).toBe(true);
    // It is no answer to keep: the next one asks again.
    expect(await asks("endless", 0.1).answer).toBe("endless");
  }, 20_000);

  test("a page that leaves frees its places, in the store too", async () => {
    const started = performance.now();
    const left = () => LONG - (performance.now() - started);
    const pages = Array.from({ length: 12 }, (_, i) => {
      const page = new AbortController();
      void fetch(`http://127.0.0.1:${app.port}/api/test-slow?name=gone-${i}`, { signal: page.signal }).catch(() => null);
      return page;
    });
    expect(await until(async () => (await inStore("gone-")) === 8)).toBe(true);
    expect(readsNow()).toEqual({ running: 8, waiting: 4 });
    for (const page of pages) page.abort();
    await reading(shop, () => query("SELECT 1 AS n"));
    expect(await until(async () => (await inStore("gone-")) === 0, left())).toBe(true);
    // Before the first of them could have ended by itself.
    expect(left()).toBeGreaterThan(0);
  }, 30_000);

  test("when others fill the store it waits for them, and says so in words when they stay", async () => {
    const log = spyOn(console, "error").mockImplementation(() => {});
    // Half of the store, and a query that wants no more than that: the other tests go on in the other half.
    const settings = { max_concurrent_queries_for_user: 8 };
    const crowd = async (name: string, seconds: number) => {
      const all = Array.from({ length: 8 }, (_, i) => direct(slow(`${name}-${i}`, seconds)).then((r) => r.text()));
      expect(await until(async () => (await inStore(`${name}-`)) === 8, 2_000)).toBe(true);
      return all;
    };
    const passing = await crowd("passing", 2.5);
    expect(await reading(shop, () => query<{ n: number }>("SELECT 1 AS n", { settings }))).toEqual([{ n: 1 }]);
    await Promise.all(passing);
    const others = await crowd("others", 14);
    const error = await reading(shop, () => query("SELECT 2 AS n", { settings })).catch((e: unknown) => e as ClickHouseError);
    expect(error).toMatchObject({ problem: "busy", message: "503|The database is busy with other reads. Try again in a moment." });
    expect((error as ClickHouseError).raw).toContain("TOO_MANY_SIMULTANEOUS_QUERIES");
    expect(String(log.mock.calls[0]![0])).toContain("TOO_MANY_SIMULTANEOUS_QUERIES");
    // A server that starts keeps trying.
    await exec("CREATE TABLE after_a_while (n UInt8) ENGINE = Memory", { settings });
    await Promise.all(others);
    const heavy = await reading(shop, () => query("SELECT groupArray(number) FROM numbers(1000000000)", { readonly: true })).catch((e: unknown) => e as ClickHouseError);
    expect(heavy).toMatchObject({ problem: "heavy" });
    log.mockRestore();
  }, 60_000);
});
