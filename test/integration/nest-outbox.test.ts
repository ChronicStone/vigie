/** A Nest app with the official outbox in a real Postgres, as separate processes on Node, and what Vigie then shows of it. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { SQL } from "bun";
import { type Actor } from "../../server/api/http.ts";
import { openRuns } from "../../server/api/open-runs.ts";
import { runFile } from "../../server/api/run-file.ts";
import { scheduleBoard } from "../../server/api/schedules.ts";
import { tracePage } from "../../server/api/trace-page.ts";
import { forVigie } from "../../server/access/reading.ts";
import { handleSent } from "../../server/app.ts";
import { config } from "../../server/config.ts";
import { flushAll } from "../../server/ingest/pipeline.ts";
import { exec, query } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";
import { owner, startAccounts } from "../support/new-server.ts";

const [CH, DATABASE, REDIS] = [process.env.CLICKHOUSE_URL, process.env.VIGIE_TEST_APP_DB, process.env.VIGIE_TEST_REDIS];
const actor: Actor = { ...owner, id: "ada", through: "app" };
const ROOT = join(import.meta.dir, "../..");
// The rest of what the adapter does, here on the real database too. It is checked with the types of its own package.
await import(join(ROOT, "packages/nestjs/test/outbox.test.ts"));
const SCHEMAS = ["story", "crash", "jobs"].map((name) => `nest_${name}_${process.pid}`) as [string, string, string];
let vigie: ReturnType<typeof Bun.serve>;
const running: Bun.Subprocess[] = [];

/** One process of the shop. `asks` adds messages in a request of its own. */
async function start(role: string, schema: string, script = ["app.mjs", role]) {
  const app = Bun.spawn(["node", `test/fixtures/nest-outbox/${script[0]}`, ...script.slice(1), schema], {
    cwd: ROOT,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "inherit",
    env: { ...process.env, DATABASE_URL: DATABASE, REDIS_URL: REDIS, VIGIE_URL: `http://127.0.0.1:${vigie.port}`, APP_ENV: "production", NODE_ENV: "test", OTEL_SERVICE_NAME: `shop-${role}`, OTEL_BSP_SCHEDULE_DELAY: "100" },
  });
  running.push(app);
  const lines = app.stdout.pipeThrough(new TextDecoderStream()).getReader();
  let heard = "";
  const says = async (word: string) => {
    while (!heard.includes(word)) {
      const { value, done } = await lines.read();
      if (done) throw new Error(`The ${role} stopped: ${heard}`);
      heard += value;
    }
    heard = "";
  };
  await says("ready");
  return {
    asks: async (name: string, messages: object[], fails = false) => {
      void app.stdin.write(`${JSON.stringify({ name, messages, fails })}\n`);
      await app.stdin.flush();
      await says("done");
    },
    exited: app.exited,
    stop: () => (app.kill("SIGTERM"), app.exited),
  };
}
async function until<T>(read: () => Promise<T>, is: (value: T) => boolean): Promise<T> {
  for (const started = Date.now(); ; await Bun.sleep(200)) {
    await flushAll();
    const value = await read();
    if (is(value) || Date.now() - started > 20_000) return value;
  }
}
const env = config.mainEnvironment;
const file = (id: string) => forVigie(() => runFile({ id, env, to: Date.now() }, actor)).catch(() => null);
const open = async () => (await forVigie(() => openRuns({ env, from: Date.now() - 3_600_000, to: Date.now() } as never))).map(({ id, state }) => [id, state]);

describe.skipIf(!CH || !DATABASE)("the outbox of a Nest app", () => {
  beforeAll(async () => {
    vigie = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (request) => handleSent(request, "127.0.0.1") });
    // The app has the package as npm gives it.
    for (const name of ["sdk", "nestjs"]) if ((await Bun.spawn(["bun", "run", "build"], { cwd: join(ROOT, "packages", name), stdout: "ignore" }).exited) !== 0) throw new Error(`${name} does not build`);
    await startAccounts();
    await migrate();
  }, 120_000);
  afterAll(async () => {
    for (const app of running) app.kill("SIGKILL");
    await vigie.stop(true);
    await using sql = new SQL(DATABASE!);
    for (const schema of SCHEMAS) await sql.unsafe(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false });
  });

  test("a message is a run of its topic, caused by the request, whichever process takes it", async () => {
    const [schema] = SCHEMAS;
    // First, so that both do not make the tables at the same moment.
    const worker = await start("worker", schema);
    const web = await start("web", schema);
    await web.asks("POST /orders", [
      { id: "m-paid", topic: "order.paid", payload: { email: "ada@shop.test" }, key: "order:7" },
      { id: "m-later", topic: "order.later", payload: {}, delay: "1h" },
      { id: "m-sync", topic: "order.sync", payload: {} },
    ]);
    // Alone in its transaction and gone at once: only the headers it left with tell which request it comes from.
    await web.asks("POST /exports", [{ id: "m-export", topic: "order.export", payload: {} }]);
    await web.asks("POST /refused", [{ id: "m-never", topic: "order.paid", payload: {}, delay: "1h" }], true);

    const paid = (await until(() => file("m-paid"), (run) => run?.state === "DONE" && Boolean(run.recorded)))!;
    expect(paid).toMatchObject({ kind: "order.paid", state: "DONE", about: "7", recorded: { by: { name: "POST /orders", service: "shop-web" } }, tries: [{ n: 1, failed: false }] });
    expect(JSON.stringify(paid)).not.toContain("ada@shop.test");
    const steps = Object.values(paid.steps)[0]!.steps.map(({ name }) => name);
    expect(steps).toEqual(expect.arrayContaining(["INSERT inbox", "SELECT 'receipt' AS sent"]));
    expect(steps.at(-1)).toBe("DELETE messages");

    expect((await until(() => file("m-sync"), (run) => run?.state === "FAILED"))).toMatchObject({ state: "FAILED", tries: [{ code: "NonRetryableMessageError", message: "No such order in the books" }], asked: { facts: { "outbox.deadLetter": "rejected" } } });
    expect(await until(() => file("m-export"), (run) => run?.state === "DONE" && Boolean(run.recorded))).toMatchObject({ state: "DONE", recorded: { by: { name: "POST /exports", service: "shop-web" } }, asked: { facts: { "outbox.transport": "bus" } } });

    // What waits is there once its transaction is. What was rolled back is in no list, and has no page.
    expect(await until(open, (runs) => runs.length > 0)).toEqual([["m-later", "scheduled"]]);
    expect(await file("m-never")).toBeNull();

    const { trace } = paid.recorded!;
    const page = await forVigie(() => tracePage({ id: trace, env }));
    expect(JSON.stringify(page)).toContain("m-later");
    // A relay looks for work twenty times a second, and says nothing of it. What else it asks at its start is seen.
    const asked = async (words: string) => (await query<{ n: number }>("SELECT count() AS n FROM spans WHERE ServiceName = 'shop-worker' AND SpanAttributes['db.query.text'] LIKE {words:String}", { params: { words } }))[0]!.n;
    expect(await asked("%CREATE SCHEMA%")).toBe(1);
    expect(await asked("%SKIP LOCKED%")).toBe(0);
    await Promise.all([web.stop(), worker.stop()]);
  }, 60_000);

  test("a worker that is killed leaves the run in its hands, and the next one finishes it", async () => {
    const [, schema] = SCHEMAS;
    const web = await start("web", schema);
    const lost = await start("dies", schema);
    await web.asks("POST /orders", [{ id: "m-crash", topic: "order.paid", payload: {} }]);
    await lost.exited;
    expect(await until(() => file("m-crash"), (run) => run?.state === "RUNNING")).toMatchObject({ state: "RUNNING", tries: [{ n: 1 }] });
    const worker = await start("worker", schema);
    const done = (await until(() => file("m-crash"), (run) => run?.state === "DONE"))!;
    expect(done).toMatchObject({ state: "DONE", tries: [{}, { failed: false }] });
    await Promise.all([web.stop(), worker.stop()]);
  }, 60_000);

  test.skipIf(!REDIS)("what a clock starts is seen by itself, and so is each thing it leads to: a cron, its message, the job of BullMQ", async () => {
    const [, , schema] = SCHEMAS;
    const shop = await start("jobs", schema, ["jobs.mjs"]);
    const job = "mails:1";
    const sent = (await until(() => file(job), (run) => run?.state === "DONE" && Boolean(run.recorded)))!;
    expect(sent).toMatchObject({ kind: "SendMail", state: "DONE", tries: [{ n: 1, failed: true, message: "Mailbox busy" }, { n: 2, failed: false }], recorded: { by: { name: "cart.left", service: "shop-jobs" } } });
    const message = (await until(() => file("m-cart"), (run) => run?.state === "DONE" && Boolean(run.recorded)))!;
    // The job was made in the run of the message, and the message in the run of the cron.
    expect(message).toMatchObject({ tries: [{ trace: sent.recorded!.trace }], recorded: { by: { name: "Carts.sweep" } } });
    const [sweep] = await query<{ id: string }>("SELECT TaskId AS id FROM spans WHERE TraceId = {trace:String} AND SpanName = 'task Carts.sweep'", { params: { trace: message.recorded!.trace } });
    expect(await file(sweep!.id)).toMatchObject({ kind: "Carts.sweep", state: "DONE" });
    expect(JSON.stringify(await forVigie(() => tracePage({ id: message.recorded!.trace, env })))).toContain("m-cart");
    expect(JSON.stringify(await forVigie(() => tracePage({ id: sent.recorded!.trace, env })))).toContain(job);

    const ran = async () => new Map((await query<{ kind: string; outcome: string; runs: number }>("SELECT TaskKind AS kind, any(Outcome) AS outcome, uniqExact(TaskId) AS runs FROM logs WHERE Kind = 'task' AND ServiceName = 'shop-jobs' GROUP BY kind")).map(({ kind, outcome, runs }) => [kind, [outcome, runs] as const]));
    const all = await until(ran, (runs) => ["Carts.refresh", "rates.sync"].every((kind) => (runs.get(kind)?.[1] ?? 0) > 2));
    expect(all.get("Carts.warm")).toEqual(["failed", 1]);
    expect([...all.keys()].toSorted()).toEqual(["Carts.refresh", "Carts.sweep", "Carts.warm", "SendMail", "cart.left", "rates.sync"]);
    const now = Date.now();
    const board = async () => new Map((await forVigie(() => scheduleBoard({ env, to: now, day: now - 3_600_000 }))).schedules.map(({ name, every, words, next, missed }) => [name, { every, words, next, missed: missed.length }]));
    const due = await until(board, (schedules) => schedules.size >= 5);
    expect(due.get("Carts.nightly")).toEqual({ every: "", words: "Weekdays 02:30", next: Bun.cron.parse("30 2 * * 1-5", now, { tz: "Europe/Paris" })!.getTime(), missed: 0 });
    expect(due.get("CountStock")).toMatchObject({ next: Math.floor(now / 3_600_000 + 1) * 3_600_000, missed: 0 });
    expect(due.get("Carts.sweep")).toMatchObject({ every: "1s", missed: 0 });
    expect([...due.keys()].toSorted()).toEqual(["Carts.nightly", "Carts.refresh", "Carts.sweep", "CountStock"]);
    // Asking Redis for its schedules is nobody's work.
    expect(await query("SELECT SpanName FROM spans WHERE ServiceName = 'shop-jobs' AND SpanAttributes['db.query.text'] ILIKE '%:repeat%' AND ParentSpanId = ''")).toEqual([]);
    await shop.stop();
  }, 60_000);
});
