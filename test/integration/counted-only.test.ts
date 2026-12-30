/** An app that keeps few of its lines and says what the others were: everything is counted, and only what was kept is a line. On a real store. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type AskJson } from "../../sdk/json/index.ts";
import { reading } from "../../server/access/reading.ts";
import { DEFAULT_PROJECT } from "../../server/access/store.ts";
import { evaluateRule } from "../../server/alerts.ts";
import { customerCalls, customerFile } from "../../server/api/customer.ts";
import { eventKinds, eventTable } from "../../server/api/events.ts";
import { type Actor } from "../../server/api/http.ts";
import { issueList } from "../../server/api/issues.ts";
import { logFacets, logPatterns, logVolume } from "../../server/api/log-page.ts";
import { logFields, logRows, readEvent } from "../../server/api/logs.ts";
import { queueBoard } from "../../server/api/queues.ts";
import { routeList, routePage } from "../../server/api/routes.ts";
import { runFile } from "../../server/api/run-file.ts";
import { runList } from "../../server/api/runs.ts";
import { tracePage } from "../../server/api/trace-page.ts";
import { handleSent } from "../../server/app.ts";
import { config } from "../../server/config.ts";
import { boundsOf } from "../../server/definitions/show.ts";
import { HERE } from "../../server/ingest/origin.ts";
import { keepFlows } from "../../server/definitions/flow-lines.ts";
import { keep } from "../../server/definitions/store.ts";
import { flushAll } from "../../server/ingest/pipeline.ts";
import { exec, query } from "../../server/lib/clickhouse.ts";
import { UNKEPT } from "../../server/lib/counted.ts";
import { openRun } from "../../server/mcp/open/run.ts";
import { openTrace } from "../../server/mcp/open/trace.ts";
import { type Call } from "../../server/mcp/tool.ts";
import { findTool } from "../../server/mcp/tools/find.ts";
import { answer } from "../../server/query/index.ts";
import { migrate } from "../../server/schema.ts";
import { app } from "../support/app.ts";
import { owner, startAccounts } from "../support/new-server.ts";

const CH = process.env.CLICKHOUSE_URL;
const env = config.mainEnvironment;
const actor: Actor = { ...owner, id: "ada", through: "app" };
const now = Date.now();
const hour = { env, from: now - 3_600_000, to: now + 1_000, services: "" };
const call = { environment: env, from: hour.from, to: hour.to, now, limit: 50, actor } as Call;
const as = <T>(read: () => Promise<T>) => reading({ project: HERE.project, environments: null, people: "shown" }, read);
const ask = async (question: AskJson) => { const told = await as(() => answer(question, boundsOf(DEFAULT_PROJECT, hour, actor))); return told.state === "measured" && told.data.shape === "one" ? told.data.value : told; };

const at = new Date(now - 10 * 60_000).toISOString();
const trace = (n: number) => n.toString(16).padStart(32, "a");
/** What the SDK sends of a request that sampling left out. */
const request = (n: number, more: object = {}) => ({ "vigie.counted": true, service: "shop-api", environment: env, timestamp: at, level: "info", method: "GET", path: "/carts/7", route: { pattern: "/carts/:id", name: "carts.show" }, status: 200, durationMs: 40, outcome: "succeeded", traceId: trace(n), user: { id: "u_lina" }, ...more });
const run = (n: number, more: object = {}) => ({ "vigie.counted": true, service: "shop-worker", environment: env, timestamp: at, level: "info", task: { id: `print-${n}`, kind: "letters.print", attempt: 1, waitMs: 300 }, operation: "task.letters.print", outcome: "succeeded", durationMs: 90, traceId: trace(1000 + n), ...more });
const error = { name: "StockGone", message: "Nothing left of lamp-7", stack: "Nothing left of lamp-7\n    at take (/app/src/stock.ts:4:2)" };

beforeAll(async () => {
  if (!CH) return;
  await startAccounts();
  await migrate();
  keep(DEFAULT_PROJECT, { app: app({ flows: { print: { steps: [{ name: "asked", on: { key: "route:carts.show" } }, { name: "printed", on: { key: "job:letters.print" }, within: "1h" }] } } }), places: {}, by: "Ada", note: "" });
  const lines = [
    ...Array.from({ length: 97 }, (_, n) => request(n)),
    ...[97, 98, 99].map((n) => request(n, { level: "error", status: 500, outcome: "failed", error })),
    // Each run was asked for by one of the requests.
    ...Array.from({ length: 10 }, (_, n) => run(n, { cause: { trace_id: trace(n), root_id: trace(n) } })),
    // Something that went wrong in neither, and what one of the requests said by itself: that line was kept.
    { "vigie.counted": true, service: "shop-api", environment: env, timestamp: at, level: "error", message: "clock drifted", error: { name: "Drift", message: "clock drifted" } },
    { service: "shop-api", environment: env, timestamp: at, level: "warn", message: "the stock is low", traceId: trace(5) },
  ];
  expect((await handleSent(new Request("http://127.0.0.1/v1/events", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(lines) }), "127.0.0.1")).status).toBe(200);
  await flushAll();
}, 60_000);
afterAll(async () => { if (CH) await exec(`DROP DATABASE IF EXISTS ${process.env.CLICKHOUSE_DATABASE ?? "vigie"} SYNC`, { withDatabase: false }); });

describe.skipIf(!CH)("100 requests and 10 runs, none of them kept", () => {
  test("are counted wherever a figure is made", () => as(async () => {
    const { rows } = await routeList(hour);
    expect(rows.find(({ route }) => route === "/carts/:id")).toMatchObject({ calls: 100, failed: 0.03 });
    expect((await routePage({ ...hour, method: "GET", route: "/carts/:id" })).calls).toBe(100);
    expect(await query("SELECT toUInt32(sum(Requests)) AS n FROM req_1m")).toEqual([{ n: 100 }]);
    expect(await query("SELECT toUInt32(sum(Attempts)) AS n FROM task_1m")).toEqual([{ n: 10 }]);
    expect((await queueBoard(hour)).queues.find(({ id }) => id === "letters.print")).toMatchObject({ finished: 10, usual: 90 });
    expect((await runList({ ...hour, state: "done" })).all).toBe(10);
    const issues = await issueList(hour);
    expect(issues.rows.map(({ title, n }) => [title, n]).toSorted()).toEqual([["Clock drifted", 1], ["Nothing left of lamp-7", 3]]);
    expect(await ask({ from: "requests", measure: "count" })).toBe(100);
    expect(await ask({ from: "route:carts.show", measure: { share: { outcome: "failed" } } } as never)).toBe(3);
    expect(await ask({ from: "tasks", measure: "count" })).toBe(10);
    await keepFlows();
    expect(await ask({ from: "flow:print", where: [{ step: "printed" }], measure: "count" } as never)).toBe(10);
    expect(await evaluateRule({ id: "slow", name: "Errors", when: { source: "request-error-rate" }, above: 2, window: "30m" } as never, env)).toBe(3);
    expect(await customerFile({ ...hour, of: "people", id: "u_lina" })).toMatchObject({ requests: 100 });
    expect((await customerCalls({ ...hour, of: "people", id: "u_lina", which: "reads" })).reduce((all, { times }) => all + times, 0)).toBe(100);
  }), 60_000);

  test("are a line nowhere", () => as(async () => {
    expect((await logRows(hour)).rows.map(({ body }) => body)).toEqual(["the stock is low"]);
    expect((await logRows({ ...hour, q: "kind:request" })).rows).toEqual([]);
    expect(await logVolume(hour)).toMatchObject({ lines: 1 });
    expect((await logPatterns(hour)).rows.length).toBe(1);
    expect(await logFacets(hour)).toMatchObject({ levels: [{ value: "warn", lines: 1 }], routes: [] });
    expect((await logFields(hour)).map(({ field }) => field)).not.toContain("route.pattern");
    expect(await eventKinds(hour)).toEqual([{ kind: "log", lines: 1 }]);
    expect(await eventTable({ ...hour, q: "kind:request" })).toMatchObject({ fields: [] });
    expect(await ask({ from: "logs", measure: "count" })).toBe(1);
    const { data } = await findTool.run({ what: "logs" } as never, call);
    expect(JSON.stringify(data)).toContain("the stock is low");
    expect(data).toHaveLength(1);
  }), 60_000);

  test("open, with what is known, and say that their line was not kept", () => as(async () => {
    const page = await tracePage({ id: trace(98), env });
    expect(page).toMatchObject({ failed: true, status: 500, took: 40, route: "/carts/:id", logs: [], counted: { attrs: { "error.message": "Nothing left of lamp-7", path: "/carts/7" } } });
    expect(page.counted!.attrs).not.toHaveProperty("vigie.counted");
    // What it said by itself is there, and the request beside it.
    expect(await tracePage({ id: trace(5), env })).toMatchObject({ logs: [{ body: "the stock is low" }], counted: { kind: "request" } });
    expect(await runFile({ id: "print-3", env, to: hour.to }, actor)).toMatchObject({ state: "DONE", unkept: true, logs: [], tries: [{ trace: trace(1003) }] });
    expect(await readEvent(page.counted!.id)).toMatchObject({ counted: true, route: "/carts/:id" });
    const [asked, ran] = [await openTrace(trace(98), call), await openRun("print-3", call)];
    expect(asked.notes).toContain(UNKEPT);
    expect(await asked.parts!.logs!()).toMatchObject({ data: [], nothing: { says: UNKEPT } });
    expect(await ran.parts!.logs!()).toMatchObject({ data: [], nothing: { says: UNKEPT } });
  }), 60_000);
});
