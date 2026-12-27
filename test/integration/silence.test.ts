import { afterAll, afterEach, beforeAll, beforeEach, expect, setSystemTime, test } from "bun:test";
import type { AlertRule } from "../../sdk/v1.ts";
import { forVigie, reading } from "../../server/access/reading.ts";
import { DEFAULT_PROJECT, projectNamed } from "../../server/access/store.ts";
import { labelFor } from "../../server/access/environment-words.ts";
import { evaluateAlerts } from "../../server/alerts.ts";
import { alertList } from "../../server/api/alerts.ts";
import { createAlert } from "../../server/api/reliability.ts";
import { config } from "../../server/config.ts";
import { inQuestion } from "../../server/definitions/as-code.ts";
import { reviewed } from "../../server/definitions/reviewed.ts";
import { neededFor } from "../../server/definitions/watching.ts";
import { whyNotHeard } from "../../server/heard.ts";
import { HERE } from "../../server/ingest/origin.ts";
import { accept, flushAll } from "../../server/ingest/pipeline.ts";
import { exec } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";
import { authDb } from "../../server/state/auth-db.ts";
import { db } from "../../server/state/db.ts";
import { DOWN_METRIC } from "../../server/state/heartbeats.ts";
import { hears, said } from "../../server/state/hearing.ts";
import { app } from "../support/app.ts";
import { owner, startAccounts } from "../support/new-server.ts";

/** An app that dies says nothing. That is news when Vigie was there to hear it, and only then. */
const CH = process.env.CLICKHOUSE_URL;
const it = test.skipIf(!CH);
const [SECOND, MIN] = [1000, 60_000];
const env = config.alertEnvironment;
/** The clock of the test. What an app sends is kept by its hour, so it is not far from now. */
let now = Date.now() - 6 * 3_600_000;
type Said = { tone: string; title: string; summary: string; fields: { label: string; at?: number; value?: string }[] };
let got: Said[] = [];
let hook: ReturnType<typeof Bun.serve>;
const onDisk = new Set<string>();

const kv = (fields: Record<string, string>) => Object.entries(fields).map(([key, stringValue]) => ({ key, value: { stringValue } }));
async function sends(attributes: Record<string, string>, environment = env) {
  accept("logs", { resourceLogs: [{ resource: { attributes: kv({ "service.name": "shop" }) }, scopeLogs: [{ logRecords: [{ timeUnixNano: `${now}000000`, severityText: "INFO", body: { stringValue: "x" }, attributes: kv(attributes) }] }] }] }, { ...HERE, environment });
  await flushAll();
}
const pays = () => sends({ operation: "payments.take", "task.kind": "payments.take", "task.id": crypto.randomUUID(), outcome: "succeeded", durationMs: "5" });
const alert = (id: string, rule: AlertRule) => void db.query("INSERT INTO alerts (id, project_id, name, family, rule, managed_in) VALUES (?, 'default', ?, 'Test', ?, 'app')").run(id, id, JSON.stringify(rule));
const question = (ask: object, more: Partial<AlertRule> = { below: 1 }): AlertRule => ({ when: { source: "question", ask: { measure: "count", ...ask }, ...("below" in more && { below: true }) } as AlertRule["when"], window: "10m", ...more });
const NOTHING_PAID = question({ from: "tasks", where: [{ kind: "payments.take" }] });
const ABSENCE = { when: { source: "absence", taskKind: "payments.take" }, below: 1, window: "10m" } as AlertRule;
const at = (id: string) => db.query<{ state: string; value: number | null; error: string | null }, [string]>("SELECT state, value, error FROM alerts WHERE id = ?").get(id)!;

const NEVER = `Nothing has come from ${labelFor(env)} yet, and alerts watch no other environment.`;
/** So long goes by with Vigie there: it hears, and looks at its alerts. */
async function passes(minutes: number) {
  for (const until = now + minutes * MIN; now < until; ) {
    setSystemTime((now += 30 * SECOND));
    for (let ago = 25; ago >= 0; ago -= 5) hears(now - ago * SECOND);
    await forVigie(() => evaluateAlerts(() => [...onDisk]));
  }
}
/** So long goes by without it. */
const isStopped = (minutes: number) => void setSystemTime((now += minutes * MIN));

beforeAll(async () => {
  if (!CH) return;
  await startAccounts();
  await migrate();
  hook = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: async (request) => { got.push((await request.json()) as Said); return new Response("ok"); } });
}, 60_000);
beforeEach(async () => {
  if (!CH) return;
  for (const table of ["alerts", "incidents", "channels", "outbox", "deaf"]) db.exec(`DELETE FROM ${table}`);
  db.exec("DELETE FROM settings WHERE key = 'heard_until'");
  db.query("INSERT INTO channels (allow_private, id, project_id, name, kind, target) VALUES (1, 'hook', 'default', 'hook', 'webhook', ?)").run(`http://127.0.0.1:${hook.port}/`);
  [got, now] = [[], now + 60 * MIN];
  onDisk.clear();
  setSystemTime(now);
  hears(now - 24 * 60 * MIN);
  db.exec("DELETE FROM deaf");
  hears(now - 1);
  db.exec("DELETE FROM deaf");
});
afterEach(() => void setSystemTime());
afterAll(async () => {
  if (!CH) return;
  await hook.stop(true);
  await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false });
});

it("a project that has never sent anything fires nothing", async () => {
  alert("payments", NOTHING_PAID);
  alert("absence", ABSENCE);
  alert("errors", { when: { source: "question", ask: { from: "requests", measure: { share: { status: { above: 499 } } } }, atLeast: 20 }, above: 5, unit: "%", window: "10m" } as AlertRule);
  await passes(15);
  for (const id of ["payments", "absence", "errors"]) expect(at(id)).toEqual({ state: "ok", value: null, error: NEVER });
  expect(got).toEqual([]);
  // All of it goes to another environment: the alert says where, and not that there is too little.
  for (let i = 0; i < 30; i++) await sends({ operation: "GET /orders", method: "GET", "route.pattern": "/orders", status: "500", durationMs: "12" }, "STG");
  await passes(1);
  expect(at("errors").error).toBe(`${NEVER} ${labelFor("STG")} sends.`);
  expect((await forVigie(() => alertList(now))).find(({ id }) => id === "errors")!.against).toMatchObject({ now: null, why: "unknown" });
}, 60_000);

it("the app dies: what watches for silence fires once and says since when, and what needs something to measure says nothing", async () => {
  alert("payments", NOTHING_PAID);
  alert("requests", question({ from: "requests" }));
  alert("absence", ABSENCE);
  // The same, as `vigie upgrade` writes it.
  alert("upgraded", inQuestion(ABSENCE)!);
  alert("share", question({ from: "tasks", measure: { share: { outcome: "succeeded" } } }, { below: 90 }));
  alert("slow", question({ from: "tasks", measure: { p95: "duration" } }, { above: 1 }));
  await pays();
  await sends({ operation: "GET /orders", method: "GET", "route.pattern": "/orders", status: "200", durationMs: "12" });
  const died = now;
  await passes(9);
  expect(["payments", "requests", "absence"].map((id) => at(id).state)).toEqual(["ok", "ok", "ok"]);
  await passes(20);
  for (const id of ["payments", "requests", "absence", "upgraded"]) expect(at(id)).toEqual({ state: "firing", value: 0, error: null });
  // Nothing was measured: it keeps what it said last, and nobody hears of it.
  expect([at("share").state, at("slow").state]).toEqual(["ok", "firing"]);
  const silent = got.filter(({ tone, title }) => tone === "firing" && !title.startsWith("slow"));
  // Those that fire together are one post, and each is told once.
  const named = silent.flatMap(({ title, fields }) => [title.replace(" is firing", ""), ...(fields.find(({ label }) => label === "Also firing")?.value?.split(", ") ?? [])]);
  expect(named.toSorted()).toEqual(["absence", "payments", "requests", "upgraded"]);
  for (const { fields, summary } of silent) {
    expect(fields.find(({ label }) => label === "Silent since")?.at).toBe(died);
    expect(summary).toMatch(/^(Nothing came|payments\.take has not run) in the last 10 min\.$/);
  }
  await pays();
  await passes(3);
  expect(at("payments").state).toBe("ok");
}, 60_000);

it("Vigie was stopped for ten minutes: it does not know, tells nobody, and fires on the first whole window", async () => {
  alert("payments", NOTHING_PAID);
  await pays();
  await passes(2);
  isStopped(10);
  const back = now;
  await passes(9);
  expect(at("payments")).toMatchObject({ state: "ok", value: null });
  expect(at("payments").error).toMatch(/^Vigie could not hear from .+ to .+\. This is known again at .+ UTC\.$/);
  expect(got).toEqual([]);
  await passes(3);
  expect(at("payments")).toEqual({ state: "firing", value: 0, error: null });
  expect(now - back).toBeLessThan(13 * MIN);
}, 60_000);

it("a restart of a few seconds does not make it deaf, and one that fires goes on firing through a stop", async () => {
  alert("payments", NOTHING_PAID);
  await pays();
  await passes(5);
  isStopped(0.5);
  await passes(7);
  expect(at("payments").state).toBe("firing");
  isStopped(10);
  await passes(2);
  expect(at("payments").state).toBe("firing");
  await passes(12);
  expect(got.map(({ tone }) => tone)).toEqual(["firing"]);
}, 60_000);

it("the store was away: nothing is said while rows wait on disk, and the count is right once they are written", async () => {
  alert("payments", NOTHING_PAID);
  await pays();
  await passes(9);
  onDisk.add("logs");
  await passes(4);
  expect(at("payments")).toMatchObject({ state: "ok", error: "What came last still waits on disk for ClickHouse, so this would count too little." });
  expect(got).toEqual([]);
  // What waited is stored: the app had gone on all along.
  await pays();
  onDisk.clear();
  await passes(3);
  expect(at("payments")).toEqual({ state: "ok", value: 1, error: null });
  expect(got).toEqual([]);
}, 60_000);

it("a first day: fewer than 100 in 10 minutes is not said before 10 minutes have passed", async () => {
  const first = `day-${now}`;
  const rule = question({ from: "requests" }, { below: 100 });
  alert("few", rule);
  // Another environment than those above: this one has never spoken.
  const order = () => sends({ operation: "GET /orders", method: "GET", "route.pattern": "/orders", status: "200", durationMs: "12" }, first);
  const looks = () => whyNotHeard(neededFor(rule, 10 * MIN, { breached: true, firing: false }, now), rule.when, first);
  expect(await reading({ project: projectNamed(authDb, DEFAULT_PROJECT)!, environments: null }, looks)).toStartWith(`Nothing has come from ${first} yet, and alerts watch no other environment.`);
  await order();
  await passes(2);
  expect(await reading({ project: projectNamed(authDb, DEFAULT_PROJECT)!, environments: null }, looks)).toMatch(/^The first events came at .+\. This is known at .+\.$/);
  await passes(9);
  expect(await reading({ project: projectNamed(authDb, DEFAULT_PROJECT)!, environments: null }, looks)).toBeNull();
}, 60_000);

it("after a stop nobody hears that a job is late, that errors are over, or that a share is wrong, until it is known", async () => {
  const fails = () => sends({ operation: "GET /orders", method: "GET", "route.pattern": "/orders", status: "500", durationMs: "12" });
  alert("late", { when: { source: "late", runs: { from: "tasks", where: [{ kind: "payments.take" }] }, clock: { every: "2m" } }, above: 2, window: "3600s", unit: "min late" } as AlertRule);
  alert("errors", question({ from: "requests", where: [{ status: { above: 499 } }] }, { above: 2 }));
  alert("share", question({ from: "requests", measure: { share: { status: { above: 499 } } } }, { above: 50, unit: "%" }));
  await pays();
  for (let i = 0; i < 4; i++) await fails();
  await passes(1);
  expect([at("late").state, at("errors").state, at("share").state]).toEqual(["ok", "firing", "firing"]);
  await passes(1);
  const before = got.length;
  isStopped(10);
  // It never stopped, and Vigie was not there.
  await passes(3);
  expect([at("late").state, at("errors").state, at("share").state]).toEqual(["ok", "firing", "firing"]);
  expect(at("errors").error).toStartWith("Vigie could not hear from ");
  expect(got).toHaveLength(before);
  await passes(8);
  // Now it is: that job really does not run, and the errors are over.
  expect([at("late").state, at("errors").state]).toEqual(["firing", "ok"]);
}, 60_000);

it("ten errors are more than two, however many were missed: a stop holds back no alert that is sure", async () => {
  alert("errors", question({ from: "requests", where: [{ status: { above: 499 } }] }, { above: 2 }));
  isStopped(10);
  onDisk.add("logs");
  for (let i = 0; i < 4; i++) await sends({ operation: "GET /orders", method: "GET", "route.pattern": "/orders", status: "500", durationMs: "12" });
  await passes(1);
  expect(at("errors").state).toBe("firing");
}, 60_000);

it("a queue whose worker died is not over: its alert stays as it was and says since when", async () => {
  const says = (kind: string, age: number) => accept("metrics", { resourceMetrics: [{ resource: { attributes: kv({ "service.name": "shop" }) }, scopeMetrics: [{ metrics: [{ name: `${config.taskMetrics}.oldest_due_age`, gauge: { dataPoints: [{ timeUnixNano: `${now}000000`, asDouble: age, attributes: kv({ "task.kind": kind }) }] } }] }] }] }, { ...HERE, environment: env });
  alert("waits", { when: { source: "oldest-due", kind: "payments.take" }, above: 300, window: "5m" });
  says("payments.take", 900);
  await flushAll();
  const died = now;
  await passes(2);
  expect(at("waits").state).toBe("firing");
  await passes(10);
  expect(at("waits").state).toBe("firing");
  expect(at("waits").error).toBe(`Nothing has measured this since ${said(died)}, so nobody knows whether it is over.`);
  // The worker is back and has nothing of that kind: it says so of another.
  says("mail.send", 1);
  await flushAll();
  await passes(1);
  expect(at("waits")).toEqual({ state: "ok", value: 0, error: null });
}, 60_000);

it("Vigie was off: a backup that is still late does not run again", async () => {
  const isDown = (value: number) => accept("metrics", { resourceMetrics: [{ resource: { attributes: kv({ "service.name": "vigie" }) }, scopeMetrics: [{ metrics: [{ name: DOWN_METRIC, gauge: { dataPoints: [{ timeUnixNano: `${now}000000`, asDouble: value, attributes: kv({ heartbeat: "backup" }) }] } }] }] }] }, { ...HERE, environment: env });
  alert("backup", { when: { source: "metric", name: DOWN_METRIC, attributes: { heartbeat: "backup" }, agg: "latest" }, above: 0, window: "5m" });
  isDown(1);
  await flushAll();
  await passes(2);
  const before = got.length;
  isStopped(10);
  await passes(1);
  isDown(1);
  await flushAll();
  await passes(2);
  expect(at("backup").state).toBe("firing");
  expect(got).toHaveLength(before);
  isDown(0);
  await flushAll();
  await passes(4);
  expect(at("backup")).toEqual({ state: "ok", value: 0, error: null });
}, 60_000);

it("a count under a limit by service would stay quiet as they die: an alert kept that way says so, and what to write instead", async () => {
  const rule = question({ from: "requests", by: ["service"] });
  alert("each", rule);
  await sends({ operation: "GET /orders", method: "GET", "route.pattern": "/orders", status: "200", durationMs: "12" });
  await passes(1);
  const says = 'Counted by service, one that sends nothing is not in the count, so this would stay quiet when one goes silent. Write one alert for each that must be heard: with Only on its page, or `where: { service: "..." }` in code.';
  expect(at("each").error).toBe(says);
  expect(() => createAlert({ name: "Each", family: "Custom", rule }, { ...owner, id: "ada", through: "app" })).toThrow(says);
  const written = (by: string[], when: object, measure: object | string = "count") => reviewed(app({ alerts: { each: { on: { key: "requests" }, measure, by, when, over: "10m" } as never } }));
  expect(written(["service"], { below: 1 })).toMatchObject([{ at: "alerts/each.by", fix: expect.stringContaining("one alert for each") }]);
  // Above a limit nothing is missed, and a share of nothing has no value to be under.
  expect([written(["service"], { above: 100 }), written(["service"], { below: 90 }, { share: { status: { below: 500 } } }), written([], { below: 1 })]).toEqual([[], [], []]);
}, 60_000);
