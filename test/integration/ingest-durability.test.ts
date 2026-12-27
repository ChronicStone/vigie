import { afterEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { freePort } from "./command.ts";

/** What Vigie answered 200 to is stored, whatever happens to the store or to Vigie. The real server, a real ClickHouse, and a door between them that can stay shut. */
const CH = process.env.CLICKHOUSE_URL;
const who = { "x-clickhouse-user": process.env.CLICKHOUSE_USER ?? "default", "x-clickhouse-key": process.env.CLICKHOUSE_PASSWORD ?? "" };
const direct = async (database: string, sql: string) => (await fetch(`${CH}/?database=${database}`, { method: "POST", headers: who, body: sql })).text();

const RESOURCE = { attributes: [{ key: "service.name", value: { stringValue: "shop" } }] };
const nano = (ms = Date.now()) => `${ms}000000`;
const spans = (list: object[]) => ({ resourceSpans: [{ resource: RESOURCE, scopeSpans: [{ spans: list }] }] });
const span = (name: string, more: object = {}, now = Date.now()) => ({ traceId: "a".repeat(32), spanId: "b".repeat(16), name, startTimeUnixNano: nano(now), endTimeUnixNano: nano(now + 5), ...more });
const logs = (bodies: string[], pad = "") => ({ resourceLogs: [{ resource: RESOURCE, scopeLogs: [{ logRecords: bodies.map((body) => ({ timeUnixNano: nano(), severityText: "INFO", body: { stringValue: body }, attributes: pad ? [{ key: "pad", value: { stringValue: pad } }] : [] })) }] }] });
const counts = (name: string, list: (number | string)[]) => ({ resourceMetrics: [{ resource: RESOURCE, scopeMetrics: [{ metrics: [{ name, histogram: { dataPoints: list.map((count) => ({ timeUnixNano: nano(), count, sum: 1 })) } }] }] }] });

let clean: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const one of clean.toReversed()) await one();
  clean = [];
});

async function until(test: () => Promise<boolean>, ms: number) {
  for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(100)) if (await test().catch(() => false)) return true;
  return false;
}

/** Lets reads and pings through. `inserts` decides about each insert. */
async function world(env: Record<string, string> = {}) {
  const database = `vigie_ingest_${process.pid}_${Math.random().toString(36).slice(2, 8)}`;
  const dataDir = mkdtempSync(join(tmpdir(), "vigie-ingest-"));
  const door: { inserts?: (body: string, forward: () => Promise<Response>) => Promise<Response | void> | Response | void; /** Vigie asks that all is on the disk. */ syncs?: () => Promise<unknown> | void } = {};
  const store = Bun.serve({
    port: 0, hostname: "127.0.0.1",
    idleTimeout: 255,
    maxRequestBodySize: 1024 ** 3,
    async fetch(request) {
      const url = new URL(request.url);
      const body = await request.text();
      const forward = () => fetch(`${CH}${url.pathname}${url.search}`, { method: request.method, headers: who, ...(body && { body }) });
      if (url.searchParams.get("query")?.startsWith("INSERT")) {
        const answer = await door.inserts?.(body, forward);
        if (answer) return answer;
      }
      if (body === "SYSTEM SYNC FILE CACHE") await door.syncs?.();
      return forward();
    },
  });
  const [ui, ingest] = [freePort(), freePort()];
  const start = async ({ env: more = {}, isWaitedFor = true }: { env?: Record<string, string>; isWaitedFor?: boolean } = {}) => {
    const server = Bun.spawn(["bun", "--no-env-file", "server/index.ts"], {
      env: { ...process.env, VIGIE_MODE: "local", VIGIE_HOST: "127.0.0.1", VIGIE_UPTIME: "off", VIGIE_UI_PORT: String(ui), VIGIE_INGEST_PORT: String(ingest), VIGIE_DATA_DIR: dataDir, VIGIE_REPLAY_MS: "300", VIGIE_FLUSH_MS: "200", CLICKHOUSE_URL: `http://127.0.0.1:${store.port}`, CLICKHOUSE_DATABASE: database, ...env, ...more },
      stdout: "ignore",
      stderr: process.env.SHOW ? "inherit" : "ignore",
    });
    clean.push(async () => (server.kill("SIGKILL"), server.exited));
    if (isWaitedFor) expect(await until(async () => (await fetch(`http://127.0.0.1:${ingest}/health`)).ok, 30_000)).toBe(true);
    return server;
  };
  clean.push(async () => {
    door.inserts = undefined;
    void store.stop(true);
    await direct("default", `DROP DATABASE IF EXISTS ${database} SYNC`);
    rmSync(dataDir, { recursive: true, force: true });
  });
  return {
    dataDir,
    app: `http://127.0.0.1:${ui}`,
    door,
    start,
    sql: (sql: string) => direct(database, sql),
    count: async (table: string, what = "count()") => Number(await direct(database, `SELECT ${what} FROM ${table}`)),
    /** As a page of the app says it. */
    page: async (signal: string, payload: object, agent: string) => (await fetch(`http://127.0.0.1:${ingest}/v1/${signal}`, { method: "POST", headers: { origin: "http://localhost:3000", "content-type": "application/json", "user-agent": `Mozilla/5.0 (Macintosh) ${agent} Chrome/140.0 Safari/537` }, body: JSON.stringify(payload) })).status,
    send: async (signal: string, payload: object | string) => (await fetch(`http://127.0.0.1:${ingest}/v1/${signal}`, { method: "POST", headers: { "content-type": "application/json" }, body: typeof payload === "string" ? payload : JSON.stringify(payload) })).status,
    health: async () => ((await (await fetch(`http://127.0.0.1:${ui}/health`, { signal: AbortSignal.timeout(1_000) })).json()) as { ingest: Record<string, number> }).ingest,
  };
}

/** Keeps sending until told to stop. `taken` holds what was answered 200, `full` how often it was asked to wait. */
function pump(send: (signal: string, payload: object) => Promise<number>, senders: number, rows: number, pad = "") {
  const state = { taken: 0, full: 0, stop: false };
  const all = Array.from({ length: senders }, async (_, sender) => {
    for (let n = 0; !state.stop; n++) {
      const status = await send("logs", logs(Array.from({ length: rows }, (_, i) => `row-${sender}-${n}-${i}`), pad)).catch(() => 0);
      if (status === 200) state.taken += rows;
      else await Bun.sleep(50);
      if (status === 429) state.full++;
    }
  });
  return { state, end: () => ((state.stop = true), Promise.all(all)) };
}

describe.skipIf(!CH)("what was accepted is stored", () => {
  test("one span with a wrong clock does not stop the others", async () => {
    const { start, send, count, sql } = await world();
    await start();
    const good = Array.from({ length: 100 }, (_, i) => span(`good-${i}`));
    const now = Date.now();
    const odd = [span("backwards", { endTimeUnixNano: nano(now - 3_600_000) }), span("tomorrow and more", { startTimeUnixNano: nano(now + 90 * 86_400_000), endTimeUnixNano: nano(now + 90 * 86_400_000) }), span("no clock", { startTimeUnixNano: "-1", endTimeUnixNano: "x" }), span("milliseconds", { startTimeUnixNano: String(now), endTimeUnixNano: String(now + 5) })];
    expect(await send("traces", spans([...good, ...odd]))).toBe(200);
    expect(await until(async () => (await count("spans")) === 104, 5_000)).toBe(true);
    expect(await sql("SELECT count() FROM spans WHERE Duration > 5000000 OR abs(dateDiff('second', Timestamp, now())) > 60")).toBe("0\n");
  }, 60_000);

  test("lines of more days than the store takes at once hold up none that came with them", async () => {
    const { start, send, count, health } = await world();
    await start();
    const day = (ago: number) => ({ timeUnixNano: nano(Date.now() - ago * 86_400_000), body: { stringValue: ago ? "of another day" : "of today" } });
    const old = Array.from({ length: 150 }, (_, i) => day(i + 1));
    expect(await send("logs", { resourceLogs: [{ resource: RESOURCE, scopeLogs: [{ logRecords: [day(0), ...old, day(0)] }] }] })).toBe(200);
    expect(await until(async () => (await count("logs", "countIf(Body = 'of today')")) === 2, 8_000)).toBe(true);
    expect(await until(async () => (await health()).spooled === 0, 5_000)).toBe(true);
    expect(await health()).toMatchObject({ refused: 0, dropped: 0 });
  }, 60_000);

  test("a page that says its visits began on 150 days holds up nobody else's", async () => {
    const { start, send, count, health, page: asPage } = await world();
    await start();
    const page = (events: object[], agent: string) => asPage("events", events, agent);
    const now = Date.now();
    const ago = (n: number) => now - (n + 3) * 86_400_000;
    await page(Array.from({ length: 150 }, (_, i) => ({ operation: "page.viewed", "page.view": `v${i}`, route: "/x", time: ago(i) })), "odd");
    // The other door, where it writes the day itself.
    const said = (i: number) => ({ timeUnixNano: nano(now), body: { stringValue: "x" }, attributes: Object.entries({ operation: "page.viewed", "page.view": `w${i}`, "page.visit": `x${i}`, "page.began": String(ago(i)) }).map(([key, value]) => ({ key, value: { stringValue: value } })) });
    const told = { resourceLogs: [{ resource: RESOURCE, scopeLogs: [{ logRecords: Array.from({ length: 150 }, (_, i) => said(i)) }] }] };
    expect(await asPage("logs", told, "odd")).toBe(200);
    expect(await send("logs", told)).toBe(200);
    expect(await page([{ operation: "page.viewed", "page.view": "real", route: "/real", time: now }], "real")).toBe(200);
    expect(await until(async () => (await count("logs", "countIf(LogAttributes['page.view'] = 'real')")) === 1, 8_000)).toBe(true);
    expect(await until(async () => (await count("visits", "uniqExact(toDate(Began))")) <= 2 && (await count("visits")) > 100, 8_000)).toBe(true);
    expect(await until(async () => (await health()).spooled === 0, 5_000)).toBe(true);
    expect(await health()).toMatchObject({ refused: 0, dropped: 0 });
  }, 60_000);

  test("a row the store cannot read is set aside and counted, alone", async () => {
    const { start, send, count, health, dataDir } = await world();
    await start();
    expect(await send("metrics", counts("sizes", [...Array.from({ length: 300 }, () => 1), -5, ...Array.from({ length: 300 }, () => 1)]))).toBe(200);
    expect(await until(async () => (await count("metrics_histogram")) === 600, 8_000)).toBe(true);
    // Far too many of them: it does not ask the store once for each.
    expect(await send("metrics", counts("sizes", Array.from({ length: 400 }, (_, i) => (i % 2 ? 1 : -5))))).toBe(200);
    expect(await until(async () => (await count("metrics_histogram")) === 800, 8_000)).toBe(true);
    expect(await until(async () => (await health()).refused === 201, 3_000)).toBe(true);
    expect(await health()).toMatchObject({ spooled: 0, dropped: 0 });
    expect(await Bun.file(join(dataDir, "refused.ndjson")).text()).toContain("sizes");
    // Only for whoever runs Vigie: these hold events, and the addresses of channels.
    for (const name of ["refused.ndjson", "vigie.db", "auth.db", "vigie.db-wal"]) expect([name, statSync(join(dataDir, name)).mode & 0o077]).toEqual([name, 0]);
    expect(await health()).not.toHaveProperty("lastError");
  }, 60_000);

  test("a spool of an earlier version comes back whole, in parts the store can take, even stopped halfway through", async () => {
    const { start, count, health, dataDir, door } = await world();
    const row = (body: string, more = {}) => JSON.stringify({ Timestamp: "2026-12-20 10:00:00.000000000", ServiceName: "shop", Environment: "DEV", Body: body, LogAttributes: { pad: "x".repeat(300) }, ...more });
    const lines = (name: string, n: number) => `${Array.from({ length: n }, (_, i) => row(`${name}-${i}`)).join("\n")}\n`;
    writeFileSync(join(dataDir, "spool-logs.ndjson"), lines("later", 60_000));
    writeFileSync(join(dataDir, "spool-logs.ndjson.replay"), lines("earlier", 30_000));
    // What broke the spool before: a table whose rows are refused comes first, and holds up all the others.
    writeFileSync(join(dataDir, "spool-spans.ndjson"), `${JSON.stringify({ Timestamp: "2026-12-20 10:00:00.000000000", SpanName: "backwards", Duration: -5 })}\n`);
    let open = false;
    // The real message, at a size that does not need a 200 MB file.
    door.inserts = (body) => (!open ? new Response("Code: 210. DB::NetException: Connection refused (NETWORK_ERROR)", { status: 500 }) : body.length > 20_000_000 ? new Response("Code: 241. DB::Exception: Query memory limit exceeded: would use 400.00 MiB (MEMORY_LIMIT_EXCEEDED)", { status: 500 }) : undefined);
    await start();
    expect(await until(async () => (await health()).spooled === 90_001, 10_000)).toBe(true);
    open = true;
    expect(await until(async () => (await count("logs", "uniqExact(Body)")) === 90_000, 30_000)).toBe(true);
    expect(await until(async () => (await health()).spooled === 0, 5_000)).toBe(true);
    expect((await health()).refused).toBe(1);
    expect(existsSync(join(dataDir, "spool-logs.ndjson")) || existsSync(join(dataDir, "spool-logs.ndjson.replay"))).toBe(false);
    expect(readdirSync(join(dataDir, "spool", "logs"))).toEqual([]);
  }, 90_000);

  test("one table the store refuses holds up no other, and comes back by itself", async () => {
    const { start, send, count, sql, health } = await world();
    await start();
    await sql("RENAME TABLE spans TO spans_away");
    expect(await send("traces", spans(Array.from({ length: 50 }, (_, i) => span(`away-${i}`))))).toBe(200);
    expect(await send("logs", logs(["still here"]))).toBe(200);
    expect(await until(async () => (await count("logs")) === 1 && (await health()).spooled === 50, 5_000)).toBe(true);
    await sql("RENAME TABLE spans_away TO spans");
    expect(await until(async () => (await count("spans")) === 50 && (await health()).spooled === 0, 8_000)).toBe(true);
  }, 60_000);

  test("rows the store took before a count made from them failed are stored once", async () => {
    const { start, send, count, sql, health } = await world();
    await start();
    // As a full disk or too many parts do it: the table has the rows by then.
    await sql("CREATE MATERIALIZED VIEW fails_mv TO spans AS SELECT toString(throwIf(Body LIKE 'twice%', 'no room')) AS SpanName FROM logs");
    for (let i = 0; i < 4; i++) {
      expect(await send("logs", logs(Array.from({ length: 5 }, (_, n) => `twice ${i}-${n}`)))).toBe(200);
      await Bun.sleep(400);
    }
    expect(await until(async () => (await health()).spooled === 20, 5_000)).toBe(true);
    await sql("DROP VIEW fails_mv SYNC");
    expect(await until(async () => (await health()).spooled === 0, 10_000)).toBe(true);
    expect([await count("logs"), await count("logs", "uniqExact(Body)")]).toEqual([20, 20]);
  }, 60_000);

  test("a store that hangs: memory stays bounded, senders are asked to wait, health answers, nothing is lost", async () => {
    const { start, send, count, health, door } = await world({ VIGIE_MAX_QUEUE_BYTES: String(8 * 1024 * 1024) });
    const server = await start();
    const memory = () => Number(Bun.spawnSync(["ps", "-o", "rss=", "-p", String(server.pid)]).stdout.toString()) / 1024;
    let open!: () => void;
    const shut = new Promise<void>((resolve) => (open = resolve));
    door.inserts = () => shut;
    const { state, end } = pump(send, 8, 500, "y".repeat(500));
    const before = memory();
    await Bun.sleep(6_000);
    const { queuedBytes } = await health();
    const after = memory();
    await end();
    expect(state.full).toBeGreaterThan(0);
    expect(queuedBytes).toBeLessThan(16 * 1024 * 1024);
    expect(after - before).toBeLessThan(250);
    door.inserts = undefined;
    open();
    expect(await until(async () => (await count("logs", "uniqExact(Body)")) === state.taken, 20_000)).toBe(true);
  }, 90_000);

  test("a stop under load keeps every row it answered for, stored or on disk for the next start", async () => {
    const { start, send, count, door } = await world();
    const server = await start();
    const { state, end } = pump(send, 8, 200);
    // Slow enough that some are always on their way.
    door.inserts = () => Bun.sleep(400);
    await Bun.sleep(3_000);
    server.kill("SIGTERM");
    await server.exited;
    await end();
    door.inserts = undefined;
    await start();
    await until(async () => (await count("logs", "uniqExact(Body)")) >= state.taken, 15_000);
    expect(await count("logs", "uniqExact(Body)")).toBeGreaterThanOrEqual(state.taken);
  }, 90_000);

  test("a stop while the store hangs ends before Docker kills it, and loses nothing", async () => {
    const { start, send, count, door } = await world();
    const server = await start();
    door.inserts = () => new Promise(() => {});
    expect(await send("logs", logs(["held-1", "held-2"]))).toBe(200);
    await Bun.sleep(600);
    expect(await send("logs", logs(["held-3"]))).toBe(200);
    const started = performance.now();
    server.kill("SIGTERM");
    await Promise.race([server.exited, Bun.sleep(12_000)]);
    expect(performance.now() - started).toBeLessThan(9_000);
    door.inserts = undefined;
    await start();
    expect(await until(async () => (await count("logs", "uniqExact(Body)")) === 3, 8_000)).toBe(true);
  }, 90_000);

  test("while another process writes Vigie's own file, an error waits, or is asked for again, and is never refused", async () => {
    const { start, send, count, dataDir } = await world();
    await start();
    const failed = (body: string) => ({ resourceLogs: [{ resource: RESOURCE, scopeLogs: [{ logRecords: [{ timeUnixNano: nano(), severityText: "ERROR", body: { stringValue: body }, attributes: [{ key: "error.name", value: { stringValue: "Declined" } }, { key: "error.message", value: { stringValue: body } }] }] }] }] });
    const other = new Database(join(dataDir, "vigie.db"));
    clean.push(async () => other.close());
    const holding = async (ms: number, body: string) => {
      other.exec("BEGIN IMMEDIATE");
      const answer = send("logs", failed(body));
      await Bun.sleep(ms);
      other.exec("COMMIT");
      return answer;
    };
    expect(await holding(1_000, "a command writes")).toBe(200);
    // What Vigie does by itself may be waiting for the file already, five seconds each, before it comes to this one.
    expect(await holding(16_000, "for too long")).toBe(503);
    expect(await send("logs", failed("for too long"))).toBe(200);
    expect(await until(async () => (await count("logs", "countIf(Fingerprint != '')")) === 2, 5_000)).toBe(true);
    expect(await send("logs", "{ not json")).toBe(400);
  }, 60_000);

  test("a data folder that cannot be written does not stop the server", async () => {
    const { start, send, count, sql, health, dataDir, door } = await world();
    const server = await start();
    mkdirSync(join(dataDir, "refused.ndjson"));
    mkdirSync(join(dataDir, "spool"), { recursive: true });
    chmodSync(join(dataDir, "spool"), 0o500);
    clean.push(async () => chmodSync(join(dataDir, "spool"), 0o700));
    // One the store cannot read, then a store that is away: neither has a place on disk.
    expect(await send("metrics", counts("sizes", [1, -5, 1]))).toBe(200);
    expect(await until(async () => (await count("metrics_histogram")) === 2, 5_000)).toBe(true);
    door.inserts = () => new Response("Code: 210. DB::NetException: Connection refused (NETWORK_ERROR)", { status: 500 });
    expect(await send("logs", logs(["held in memory"]))).toBe(200);
    await Bun.sleep(1_500);
    expect(server.exitCode).toBeNull();
    expect((await health()).refused).toBe(1);
    door.inserts = undefined;
    expect(await until(async () => (await sql("SELECT Body FROM logs")) === "held in memory\n", 5_000)).toBe(true);
  }, 60_000);

  test("when the space for the spool is full, senders are asked to wait, and what was taken is kept", async () => {
    const { start, send, count, health, door } = await world({ VIGIE_MAX_SPOOL_BYTES: "20000" });
    await start();
    door.inserts = () => new Response("Code: 243. DB::Exception: Cannot reserve 1.00 MiB, not enough space (NOT_ENOUGH_SPACE)", { status: 500 });
    let taken = 0;
    const answers: number[] = [];
    for (let i = 0; i < 8; i++) {
      const status = await send("logs", logs(Array.from({ length: 20 }, (_, n) => `full-${i}-${n}`)));
      answers.push(status);
      if (status === 200) taken += 20;
      await Bun.sleep(300);
    }
    expect(answers[0]).toBe(200);
    expect(answers.at(-1)).toBe(429);
    // What has a place of its own goes on.
    expect(await send("metrics", counts("sizes", [1]))).toBe(200);
    expect(await health()).toMatchObject({ dropped: 0 });
    door.inserts = undefined;
    expect(await until(async () => (await count("logs", "uniqExact(Body)")) === taken && (await count("metrics_histogram")) === 1, 8_000)).toBe(true);
    expect(await send("logs", logs(["room again"]))).toBe(200);
  }, 60_000);

  test("store away and no place left on disk: what was answered for outlives a kill, and the rest was refused", async () => {
    const { start, send, count, door } = await world({ VIGIE_MAX_SPOOL_BYTES: "400000" });
    const server = await start();
    const taken = new Set<string>();
    door.inserts = () => new Response("Code: 210. DB::NetException: Connection refused (NETWORK_ERROR)", { status: 500 });
    let refused = 0;
    for (let i = 0; i < 400 && refused < 20; i++) {
      if ((await send("logs", logs([`kept-${i}`], "z".repeat(3_000)))) === 200) taken.add(`kept-${i}`);
      else refused++;
      await Bun.sleep(refused ? 40 : 4);
    }
    expect([taken.size > 50, refused]).toEqual([true, 20]);
    server.kill("SIGKILL");
    await server.exited;
    door.inserts = undefined;
    await start();
    expect(await until(async () => (await count("logs", "uniqExact(Body)")) === taken.size, 10_000)).toBe(true);
    expect(await count("logs")).toBe(taken.size);
  }, 60_000);

  test("what was answered 200 while Vigie waits for its store outlives a stop of that start", async () => {
    const vigie = await world();
    const starting = await vigie.start({ env: { CLICKHOUSE_URL: "http://127.0.0.1:1" }, isWaitedFor: false });
    expect(await until(async () => (await vigie.send("logs", logs(["early-first"]))) === 200, 20_000)).toBe(true);
    const answers = await Promise.all(Array.from({ length: 40 }, (_, i) => vigie.send("logs", logs([`early-${i}`]))));
    expect(new Set(answers)).toEqual(new Set([200]));
    starting.kill("SIGTERM");
    await starting.exited;
    await vigie.start();
    expect(await until(async () => (await vigie.count("logs", "uniqExact(Body)")) === 41, 10_000)).toBe(true);
    expect(await vigie.count("logs")).toBe(41);
  }, 60_000);

  test("killed while it reads what it took early, Vigie loses none of it, nor stores one twice", async () => {
    const vigie = await world();
    const starting = await vigie.start({ env: { CLICKHOUSE_URL: "http://127.0.0.1:1" }, isWaitedFor: false });
    expect(await until(async () => (await vigie.send("logs", logs(["taken-first"]))) === 200, 20_000)).toBe(true);
    // More than go to the store at once.
    const answers = await Promise.all(Array.from({ length: 149 }, (_, i) => vigie.send("logs", logs([`taken-${i}`]))));
    expect(new Set(answers)).toEqual(new Set([200]));
    starting.kill("SIGKILL");
    await starting.exited;
    // Twice it is killed as the store has the first of them: once without having stored them, once without having said so.
    for (const isStored of [false, true]) {
      const reached = Promise.withResolvers<void>();
      vigie.door.inserts = async (body, forward) => {
        if (!body.includes("taken-")) return;
        if (isStored) await forward();
        reached.resolve();
        return new Promise<Response>(() => {});
      };
      const reading = await vigie.start({ isWaitedFor: false });
      await reached.promise;
      reading.kill("SIGKILL");
      await reading.exited;
    }
    vigie.door.inserts = undefined;
    await vigie.start();
    expect(await until(async () => (await vigie.count("logs", "uniqExact(Body)")) === 150, 10_000)).toBe(true);
    await Bun.sleep(1_500);
    expect(await vigie.count("logs")).toBe(150);
    expect(readdirSync(join(vigie.dataDir, "taken-early", "sent"))).toEqual([]);
  }, 60_000);

  test("what waited on disk leaves it once the store has it on its own disk: a power cut as it catches up takes nothing", async () => {
    const vigie = await world();
    const seen = { early: 0, spool: 0 };
    const files = (folder: string) => (existsSync(join(vigie.dataDir, folder)) ? readdirSync(join(vigie.dataDir, folder)).filter((name) => /\.(taken|ndjson)$/.test(name)).length : 0);
    const starting = await vigie.start({ env: { CLICKHOUSE_URL: "http://127.0.0.1:1" }, isWaitedFor: false });
    expect(await until(async () => (await vigie.send("logs", logs(["before-open"]))) === 200, 20_000)).toBe(true);
    starting.kill("SIGKILL");
    await starting.exited;
    // How many files are there still when Vigie asks for the disk, once their rows were taken.
    let isStored = "";
    vigie.door.inserts = async (body, forward) => {
      if (body.includes("while-away") && !isStored) return new Response("Code: 210. DB::NetException: away", { status: 503 });
      const answer = await forward();
      isStored = /before-open|while-away/.exec(body)?.[0] ?? isStored;
      return answer;
    };
    vigie.door.syncs = () => {
      if (isStored === "before-open") seen.early ||= files("taken-early/sent");
      if (isStored === "while-away") seen.spool ||= files("spool/logs");
    };
    await vigie.start();
    expect(await until(async () => files("taken-early/sent") === 0, 10_000)).toBe(true);
    isStored = "";
    expect(await vigie.send("logs", logs(["while-away"]))).toBe(200);
    expect(await until(async () => files("spool/logs") === 1, 10_000)).toBe(true);
    isStored = "back";
    expect(await until(async () => files("spool/logs") === 0, 10_000)).toBe(true);
    expect(seen).toEqual({ early: 1, spool: 1 });
    expect(await vigie.count("logs")).toBe(2);
  }, 60_000);

  // The second store is so slow to write that Vigie, which has ten seconds, stops before it is done.
  test.each([500, 8_500])("stopped as it catches up, with more coming in, Vigie stores nothing twice: a disk that takes %i ms", async (slow) => {
    const vigie = await world();
    const server = await vigie.start();
    let isAway = true;
    vigie.door.inserts = (body) => (isAway && body.includes("caught-") ? new Response("ECONNREFUSED", { status: 503 }) : undefined);
    expect(await vigie.send("logs", logs(["caught-1", "caught-2"]))).toBe(200);
    expect(await until(async () => (await vigie.health()).spooled === 2, 10_000)).toBe(true);
    // The store has them, and its disk is slow to say so. Meanwhile more arrives, which finds the store away, and Vigie is told to stop.
    const [asked, isOnDisk] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    vigie.door.syncs = () => (asked.resolve(), isOnDisk.promise);
    isAway = false;
    await asked.promise;
    isAway = true;
    expect(await vigie.send("logs", logs(["caught-3"]))).toBe(200);
    server.kill("SIGTERM");
    await Bun.sleep(slow);
    isOnDisk.resolve();
    await server.exited;
    isAway = false;
    await vigie.start();
    expect(await until(async () => (await vigie.count("logs", "uniqExact(Body)")) === 3, 10_000)).toBe(true);
    await Bun.sleep(700);
    expect(await vigie.count("logs")).toBe(3);
  }, 60_000);

  test("lines the store always refuses hold up none that came with them, nor later, and are said", async () => {
    const vigie = await world();
    const early = async (send: () => Promise<number>[]) => {
      const starting = await vigie.start({ env: { CLICKHOUSE_URL: "http://127.0.0.1:1" }, isWaitedFor: false });
      expect(await until(async () => (await fetch(`${vigie.app}/health`)).status === 503, 20_000)).toBe(true);
      expect(new Set(await Promise.all(send()))).toEqual(new Set([200]));
      starting.kill("SIGKILL");
      await starting.exited;
    };
    // A store whose owner lets it take fewer days at once than Vigie asks for, even in parts.
    vigie.door.inserts = (body) => (body.includes("day-") ? new Response("Code: 252. DB::Exception: Too many partitions for single INSERT block (more than 10). (TOO_MANY_PARTS)", { status: 500 }) : undefined);
    const days = logs(Array.from({ length: 120 }, (_, i) => `day-${i}`));
    days.resourceLogs[0]!.scopeLogs[0]!.logRecords.forEach((one, i) => void (one.timeUnixNano = nano(Date.now() - i * 86_400_000)));
    await early(() => [...Array.from({ length: 10 }, (_, i) => vigie.send("logs", logs([`beside-${i}`]))), vigie.send("logs", days), vigie.send("traces", spans([span("beside")]))]);
    // One that Vigie cannot open, whoever it runs as.
    const folder = join(vigie.dataDir, "taken-early", "sent");
    mkdirSync(join(folder, "0000000000000001-000000.taken"));
    let running = await vigie.start();
    expect(await until(async () => (await vigie.count("logs")) === 10 && (await vigie.count("spans")) === 1, 10_000)).toBe(true);
    expect((await vigie.health()).refused).toBe(121);
    expect(await Bun.file(join(vigie.dataDir, "refused.ndjson")).text()).toMatch(/"table":"logs","why":"Error: EISDIR.*"rows":1\}\n.*"table":"logs","why":"Code: 252.*"rows":120\}\n$/);
    running.kill("SIGKILL");
    await running.exited;
    await early(() => Array.from({ length: 5 }, (_, i) => vigie.send("logs", logs([`later-${i}`]))));
    running = await vigie.start();
    expect(await until(async () => (await vigie.count("logs")) === 15, 10_000)).toBe(true);
    await Bun.sleep(1_500);
    expect([await vigie.count("logs"), await vigie.count("spans"), (await vigie.health()).refused]).toEqual([15, 1, 0]);
    expect(readdirSync(folder).map((name) => name.split(".")[1])).toEqual(["refused", "refused"]);
  }, 60_000);

  test("the time an app is refused for lack of room on disk is one Vigie could not hear", async () => {
    const vigie = await world({ VIGIE_MAX_SPOOL_BYTES: "20000" });
    await vigie.start();
    // Until when it was deaf the last time: a refusal right after a start goes on from it.
    const deafUntil = () => { const db = new Database(join(vigie.dataDir, "vigie.db"), { readonly: true }); const { at } = db.query<{ at: number }, []>("SELECT max(until) AS at FROM deaf").get()!; db.close(); return at; };
    vigie.door.inserts = () => new Response("Code: 210. Connection refused (NETWORK_ERROR)", { status: 503 });
    let refusedAt = 0;
    for (const end = Date.now() + 20_000; !refusedAt && Date.now() < end; await Bun.sleep(100)) if ((await vigie.send("logs", logs(["order"], "x".repeat(2_000)))) === 429) refusedAt = Date.now();
    expect(refusedAt).toBeGreaterThan(0);
    // It sends nothing for a moment, as an app that waits before it tries again.
    await Bun.sleep(4_000);
    vigie.door.inserts = undefined;
    expect(await until(async () => (await vigie.send("logs", logs(["order"]))) === 200, 10_000)).toBe(true);
    expect(deafUntil() - refusedAt).toBeGreaterThan(3_000);
  }, 60_000);

  test("a batch the store took without its answer reaching Vigie is stored once, and counted once", async () => {
    const { start, send, count, sql, health, door, dataDir } = await world();
    const server = await start();
    const request = (body: string) => ({ resourceLogs: [{ resource: RESOURCE, scopeLogs: [{ logRecords: [{ timeUnixNano: nano(), severityText: "INFO", body: { stringValue: body }, attributes: Object.entries({ kind: "request", status: "200", method: "GET", "route.pattern": "/orders", durationMs: "12" }).map(([key, stringValue]) => ({ key, value: { stringValue } })) }] }] }] });
    let cut = 3;
    door.inserts = async (_, forward) => {
      if (cut-- <= 0) return;
      await forward();
      return new Response("<h1>504 Gateway Time-out</h1>", { status: 504 });
    };
    for (let i = 0; i < 6; i++) {
      expect(await send("logs", request(`order-${i}`))).toBe(200);
      await Bun.sleep(250);
    }
    expect(await until(async () => (await health()).spooled === 0 && (await count("logs", "uniqExact(Body)")) === 6, 10_000)).toBe(true);
    // A stop in the middle: what was on its way is on disk, and the store has it too.
    door.inserts = async (_, forward) => (await forward(), await new Promise<never>(() => {}));
    expect(await send("logs", request("order-6"))).toBe(200);
    await Bun.sleep(600);
    server.kill("SIGTERM");
    await server.exited;
    expect(readdirSync(join(dataDir, "spool", "logs"))).toHaveLength(1);
    door.inserts = undefined;
    await start();
    expect(await until(async () => readdirSync(join(dataDir, "spool", "logs")).length === 0, 8_000)).toBe(true);
    expect(await count("logs")).toBe(7);
    expect(await sql("SELECT sum(Requests) FROM req_1m")).toBe("7\n");
  }, 90_000);

  test("what a counter said while the store was away is counted once, also when Vigie starts again before it is back", async () => {
    const { start, send, sql, door, dataDir } = await world();
    const began = Date.now() - 30 * 60_000;
    let at = Date.now() - 20 * 60_000;
    // One of each, that say how much there was since the app started.
    const say = async (total: number) => {
      at += 60_000;
      const point = { startTimeUnixNano: nano(began), timeUnixNano: nano(at) };
      const resource = { attributes: [...RESOURCE.attributes, { key: "service.instance.id", value: { stringValue: "w1" } }] };
      expect(await send("metrics", { resourceMetrics: [{ resource, scopeMetrics: [{ metrics: [
        { name: "orders", sum: { isMonotonic: true, aggregationTemporality: 2, dataPoints: [{ ...point, asDouble: total }] } },
        { name: "took", histogram: { aggregationTemporality: 2, dataPoints: [{ ...point, count: total, sum: total * 2, bucketCounts: [total, 0], explicitBounds: [5] }] } },
      ] }] }] })).toBe(200);
    };
    const server = await start();
    await say(1000);
    await say(1010);
    expect(await until(async () => (await sql("SELECT count() FROM metrics_sum")) === "2\n", 8_000)).toBe(true);
    door.inserts = () => new Response("away", { status: 502 });
    await say(1110);
    await say(1210);
    server.kill("SIGTERM");
    await server.exited;
    expect(readdirSync(join(dataDir, "spool", "metrics_sum")).length).toBeGreaterThan(0);
    // It is still away when Vigie is back, and an app sends at once.
    await start();
    await say(1213);
    door.inserts = undefined;
    expect(await until(async () => (await sql("SELECT count() FROM metrics_sum")) === "5\n" && (await sql("SELECT count() FROM metrics_histogram")) === "5\n", 15_000)).toBe(true);
    expect(await sql("SELECT sum(Added) FROM metrics_sum")).toBe("213\n");
    expect(await sql("SELECT sum(NewCount), sum(NewSum) FROM metrics_histogram")).toBe("213\t426\n");
  }, 90_000);
});
