import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CH = process.env.CLICKHOUSE_URL;
const PG = process.env.VIGIE_TEST_APP_DB;

/** Against a real Postgres, with a real deadlock in it. */
test.skipIf(!CH || !PG)("a database says its size, what it read from its cache and the deadlocks of the period, and nothing when nobody measures it", async () => {
  const database = `vigie_figures_${process.pid}`;
  const script = `
    const { SQL } = await import("bun");
    const { migrate } = await import("./server/schema.ts");
    await migrate();
    const { statementList } = await import("./server/api/statements.ts");
    const { measureDatabase } = await import("./server/database-figures.ts");
    const { accept, flushAll, pipelineHealth } = await import("./server/ingest/pipeline.ts");
    const { config } = await import("./server/config.ts");
    const env = config.mainEnvironment;
    const began = Date.now() - 3600_000;
    const read = async (from = began, to = Date.now() + 1000) => { await flushAll(); const { holds, series } = await statementList({ env, from, to }); return holds && { ...holds, seen: series.holds.size.length > 0 }; };
    const none = await read();

    // Counted since Postgres first ran: what was there before the period is not of it.
    await measureDatabase();
    const calm = await read();
    // Nor does what Vigie checks itself pass for something an app sent: "Nothing has arrived since" goes by this.
    await (await import("./test/support/new-server.ts")).startAccounts();
    const { keepChecks } = await import("./server/checked.ts");
    keepChecks([{ id: "shop", project: "default", at: Date.now(), ok: true, status: 200, ms: 40 }]);
    const heard = pipelineHealth().lastEventAt;
    const pg = new SQL({ url: process.env.VIGIE_APP_DATABASE_URL, max: 4 });
    await pg\`DROP TABLE IF EXISTS shelf\`;
    await pg\`CREATE TABLE shelf (id int PRIMARY KEY, n int)\`;
    await pg\`INSERT INTO shelf VALUES (1, 0), (2, 0)\`;
    const crossed = (first, second) => pg.begin(async (tx) => { await tx\`UPDATE shelf SET n = n + 1 WHERE id = \${first}\`; await Bun.sleep(300); await tx\`UPDATE shelf SET n = n + 1 WHERE id = \${second}\`; }).then(() => 0, () => 1);
    const lost = (await Promise.all([crossed(1, 2), crossed(2, 1)])).reduce((a, b) => a + b);
    await pg\`DROP TABLE shelf\`;
    await pg.end();
    await Bun.sleep(1500);
    await measureDatabase();
    const locked = await read();

    // The counters begin again: nothing happened.
    const sent = (service, at, values) => accept("metrics", { resourceMetrics: [{ resource: { attributes: [{ key: "service.name", value: { stringValue: service } }, { key: "deployment.environment.name", value: { stringValue: env } }] }, scopeMetrics: [{ metrics: Object.entries(values).map(([name, value]) => ({ name: "postgresql." + name, sum: { aggregationTemporality: 2, isMonotonic: name !== "db_size", dataPoints: [{ timeUnixNano: String(BigInt(at) * 1000000n), asInt: String(value) }] } })) }] }] });
    const old = Date.now() - 86_400_000;
    sent("db", old, { db_size: 1000, deadlocks: 40, blks_hit: 900, blks_read: 100 });
    sent("db", old + 60_000, { db_size: 3000, deadlocks: 3, blks_hit: 90, blks_read: 0 });
    sent("db", old + 120_000, { db_size: 5000, deadlocks: 5, blks_hit: 180, blks_read: 10 });
    const again = await read(old - 60_000, old + 180_000);

    // Someone else measures it: Vigie does not do it a second time.
    sent("db", Date.now(), { db_size: 5000 });
    await flushAll();
    const twice = await measureDatabase();
    console.log(JSON.stringify({ heard, none, calm, lost, locked, again, twice }));
    process.exit(0);
  `;
  const child = Bun.spawn(["bun", "-e", script], { env: { ...process.env, CLICKHOUSE_DATABASE: database, VIGIE_APP_DATABASE_URL: PG!, VIGIE_DATA_DIR: mkdtempSync(join(tmpdir(), "vigie-figures-")) }, stdout: "pipe", stderr: "inherit" });
  const out = JSON.parse((await new Response(child.stdout).text()).trim().split("\n").at(-1)!);
  await fetch(`${CH}/`, { method: "POST", headers: { "X-ClickHouse-User": process.env.CLICKHOUSE_USER ?? "default", "X-ClickHouse-Key": process.env.CLICKHOUSE_PASSWORD ?? "" }, body: `DROP DATABASE IF EXISTS ${database} SYNC` });
  expect(out.heard).toBe(0);
  expect(out.none).toBeNull();
  expect(out.calm).toEqual({ size: expect.any(Number), deadlocks: 0, cached: null, seen: true });
  expect(out.calm.size).toBeGreaterThan(1_000_000);
  expect(out.lost).toBe(1);
  expect(out.locked.deadlocks).toBe(1);
  expect(out.locked.cached).toBeGreaterThan(0.5);
  expect(out.locked.cached).toBeLessThanOrEqual(1);
  expect(out.again).toEqual({ size: 5000, deadlocks: 2, cached: 0.9, seen: true });
  expect(out.twice).toBe(false);
}, 60_000);

/** A firewall drops one connection and tells nobody: neither side hears of it again. */
test.skipIf(!CH || !PG)("a connection to the database that dies without a word costs one measure, not all of them", async () => {
  const database = `vigie_dead_${process.pid}`;
  const script = `
    const to = new URL(process.env.REAL_DB);
    const real = { hostname: to.hostname, port: Number(to.port) };
    let dead = false;
    const old = new Set();
    let taken = 0;
    const lost = (socket) => dead && old.has(socket);
    const between = Bun.listen({ port: 0, hostname: "127.0.0.1", socket: {
      open(app) {
        app.data = { wait: [] };
        if (++taken > 40) return void app.end();
        if (!dead) old.add(app);
        void Bun.connect({ ...real, socket: { open(pg) { app.data.pg = pg; for (const part of app.data.wait) pg.write(part); }, data(_, part) { if (!lost(app)) app.write(part); }, close() { if (!lost(app)) app.end(); } } });
      },
      data(app, part) { if (lost(app)) return; app.data.pg ? app.data.pg.write(part) : app.data.wait.push(new Uint8Array(part)); },
      close(app) { app.data.pg?.end(); },
    } });
    to.port = String(between.port);
    process.env.VIGIE_APP_DATABASE_URL = String(to);
    const { migrate } = await import("./server/schema.ts");
    await migrate();
    const { measureDatabase } = await import("./server/database-figures.ts");
    const { readOnly } = await import("./server/lib/appdb.ts");
    const first = await measureDatabase();
    dead = true;
    const began = Date.now();
    const second = await Promise.race([measureDatabase(), Bun.sleep(20_000).then(() => "still waiting")]);
    const took = Date.now() - began;
    const third = await Promise.race([measureDatabase(), Bun.sleep(20_000).then(() => "still waiting")]);
    // Three at once: no place in the pool stayed with the dead one.
    const all = await Promise.race([Promise.all([1, 2, 3].map((n) => readOnly("SELECT " + n + " AS n, pg_sleep(0.2)"))).then((rows) => rows.length), Bun.sleep(5000).then(() => "still waiting")]);
    console.log(JSON.stringify({ first, second, took, third, all }));
    process.exit(0);
  `;
  const child = Bun.spawn(["bun", "-e", script], { env: { ...process.env, CLICKHOUSE_DATABASE: database, REAL_DB: PG!, VIGIE_DATA_DIR: mkdtempSync(join(tmpdir(), "vigie-dead-")) }, stdout: "pipe", stderr: "inherit" });
  const out = JSON.parse((await new Response(child.stdout).text()).trim().split("\n").at(-1)!);
  await fetch(`${CH}/`, { method: "POST", headers: { "X-ClickHouse-User": process.env.CLICKHOUSE_USER ?? "default", "X-ClickHouse-Key": process.env.CLICKHOUSE_PASSWORD ?? "" }, body: `DROP DATABASE IF EXISTS ${database} SYNC` });
  expect(out).toMatchObject({ first: true, second: false, third: true, all: 3 });
  expect(out.took).toBeLessThan(10_000);
}, 90_000);

/** It takes every connection and closes it at once, as a proxy does before a database that is gone. */
test("a database that is away is asked a few times, not without end", async () => {
  const script = `
    const knocks = [];
    const door = Bun.listen({ port: 0, hostname: "127.0.0.1", socket: { open(socket) { knocks.push(Date.now()); socket.end(); if (knocks.length > 100) door.stop(true); }, data() {} } });
    process.env.VIGIE_APP_DATABASE_URL = "postgres://a:b@127.0.0.1:" + door.port + "/c";
    const { readOnly } = await import("./server/lib/appdb.ts");
    const said = new Set();
    // Ten pages and a timer that ask all the time.
    const asking = setInterval(() => { for (let i = 0; i < 10; i++) void readOnly("SELECT 1", [], 1000).catch((error) => said.add(error.message)); }, 250);
    await Bun.sleep(10_000);
    clearInterval(asking);
    console.log(JSON.stringify({ knocks: knocks.length, said: [...said] }));
    process.exit(0);
  `;
  const child = Bun.spawn(["bun", "-e", script], { env: { ...process.env, VIGIE_DATA_DIR: mkdtempSync(join(tmpdir(), "vigie-away-")) }, stdout: "pipe", stderr: "inherit" });
  const out = JSON.parse((await new Response(child.stdout).text()).trim().split("\n").at(-1)!);
  expect(out.knocks).toBeLessThanOrEqual(10);
  expect(out.said).toEqual(["503|Your app's database does not answer"]);
}, 30_000);
