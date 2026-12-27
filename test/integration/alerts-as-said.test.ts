/** Alerts written as a sentence, on a real store: what each measures, and when it speaks. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type AlertJson, type AppJson } from "../../sdk/json/index.ts";
import { localAccess } from "../../server/access/can.ts";
import { reading } from "../../server/access/reading.ts";
import { DEFAULT_PROJECT } from "../../server/access/store.ts";
import { evaluateRule, syncCodeAlerts } from "../../server/alerts.ts";
import { checkMonitorUrl } from "../../server/lib/checked-url.ts";
import { keepChecks } from "../../server/checked.ts";
import { config } from "../../server/config.ts";
import { against } from "../../server/definitions/against.ts";
import { reviewed } from "../../server/definitions/reviewed.ts";
import { keep } from "../../server/definitions/store.ts";
import { understood } from "../../server/definitions/understood.ts";
import { alertsOf, groupsPast, measuredOver, type Watched } from "../../server/definitions/watching.ts";
import { HERE } from "../../server/ingest/origin.ts";
import { flushAll } from "../../server/ingest/pipeline.ts";
import { exec, insert } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";
import { db } from "../../server/state/db.ts";
import { app } from "../support/app.ts";
import { startAccounts } from "../support/new-server.ts";

const MINUTE = 60_000;
const now = Date.now();
const env = config.alertEnvironment;
const url = checkMonitorUrl("https://shop.example/health");
const line = (ago: number, attributes: Record<string, string | number>, version = "v1") => JSON.stringify({ Timestamp: new Date(now - ago * MINUTE).toISOString(), TraceId: crypto.randomUUID(), ServiceName: "api", ServiceVersion: version, Environment: env, LogAttributes: Object.fromEntries(Object.entries(attributes).map(([key, value]) => [key, String(value)])) });
const many = (n: number, of: (i: number) => string) => Array.from({ length: n }, (_, i) => of(i));

const flows: AppJson["flows"] = { order: { steps: [{ name: "paid", on: { key: "route:orders.pay" }, id: [{ ref: "route.params.id" }] }, { name: "sent", on: { key: "job:Ship" }, id: [{ ref: "task.payload.id" }], within: "1h" }] } };
const paid = { key: "event:order.paid" } as const;
const said = {
  busy: { on: paid, measure: "count", when: { above: 25, than: "yesterday" }, over: "1h" },
  quiet: { on: paid, measure: "count", when: { below: 20, than: "last week" }, over: "1h" },
  cards: { on: paid, where: { method: "card" }, measure: { avg: "total" }, when: { above: 10, than: { others: { method: "transfer" } } }, over: "1h" },
  methods: { on: paid, measure: "count", by: ["method"], when: { above: 50, than: "yesterday" }, over: "1h" },
  release: { on: { key: "all:requests" }, measure: { p95: "duration" }, when: { above: 20, than: "last release" }, over: "1h" },
  usual: { on: paid, measure: "count", when: { below: "usual" }, over: "1h" },
  queries: { on: { key: "all:requests" }, measure: { max: "queries" }, per: "request", when: { above: 20 }, over: "1h" },
  promise: { on: { key: "all:requests" }, measure: { share: { outcome: "succeeded" } }, when: { keep: 90 }, over: "1d" },
  address: { on: { key: `address:${url}` }, measure: { share: { outcome: "succeeded" } }, when: { keep: 50 }, over: "1d" },
  slow: { on: { key: `address:${url}` }, measure: { max: "duration" }, when: { above: 100 }, over: "1h" },
  stuck: { on: { key: "flow:order" }, where: { state: "stuck" }, measure: "count", when: { above: 0 }, over: "5m", by: ["step"] },
} satisfies Record<string, AlertJson>;
const definitions = app({ flows, alerts: said, events: { "order.paid": { is: "event", id: "order.paid", fields: { total: { kind: "money", unit: "EUR" }, method: { kind: "choice", values: ["card", "transfer"] } } } } });

describe.skipIf(!process.env.CLICKHOUSE_URL)("alerts, as they are said", () => {
  const as = <T>(run: () => T) => reading({ project: HERE.project, environments: null, people: "shown" }, run);
  const rule = (id: keyof typeof said) => alertsOf(DEFAULT_PROJECT, understood(definitions)).find((one) => one.id === id)!.rule;
  const value = (id: keyof typeof said) => as(() => evaluateRule(rule(id), env, id));
  beforeAll(async () => {
    await startAccounts();
    await migrate();
    expect(reviewed(definitions)).toEqual([]);
    keep(DEFAULT_PROJECT, { app: definitions, places: {}, by: "Ada", note: "" });
    syncCodeAlerts();
    const order = (ago: number, method: string, total: number) => line(ago, { operation: "order.paid", "vigie.is": "event", method, total, "total.currency": "EUR" });
    const request = (ago: number, durationMs: number, outcome: string, version: string, queries = 3) => line(ago, { method: "GET", "route.pattern": "/cart", status: outcome === "failed" ? 500 : 200, durationMs, outcome, "db.queries": queries }, version);
    await insert("logs", [
      // Today 12 in the last hour, yesterday at the same time 8, a week ago 20.
      ...many(9, (i) => order(5 + i, "card", 33)), ...many(3, (i) => order(5 + i, "transfer", 30)),
      ...many(4, (i) => order(1445 + i, "card", 30)), ...many(4, (i) => order(1445 + i, "transfer", 30)),
      ...many(20, (i) => order(7 * 1440 + 5 + i, "card", 30)),
      // v2 came three hours ago, and is slower. One of its requests fails, and one runs 40 queries.
      ...many(20, (i) => request(185 + i, 100, "succeeded", "v1")), request(180, 100, "succeeded", "v2"), ...many(18, (i) => request(10 + i, 150, "succeeded", "v2")), request(9, 150, "failed", "v2", 40),
      // Paid three days ago and never sent. The other one was.
      line(3 * 1440, { method: "POST", "route.pattern": "/pay", "route.name": "orders.pay", status: 200, "route.params.id": "o1" }), line(3 * 1440, { method: "POST", "route.pattern": "/pay", "route.name": "orders.pay", status: 200, "route.params.id": "o2" }), line(3 * 1440 - 5, { "task.kind": "Ship", "task.id": "s", outcome: "succeeded", "task.payload.id": "o2" }),
    ].join("\n"));
    // Asked by this Vigie: one of the four did not answer. The checks have the name of the first alert on that address.
    keepChecks(many(4, (i) => String(i)).map((i) => ({ id: "address", project: DEFAULT_PROJECT, at: now - (Number(i) + 1) * MINUTE, ok: i !== "2", status: i === "2" ? 503 : 200, ms: 20 + Number(i) * 50 })));
    await flushAll();
  }, 60_000);
  afterAll(async () => { for (const table of ["definitions", "alerts", "monitors"]) db.query(`DELETE FROM ${table}`).run(); if (process.env.CLICKHOUSE_URL) await exec(`DROP DATABASE IF EXISTS ${process.env.CLICKHOUSE_DATABASE ?? "vigie"} SYNC`, { withDatabase: false }); });

  test("how many percent more than yesterday, or less than last week", async () => {
    expect(await value("busy")).toBeCloseTo(50);
    expect(rule("busy")).toMatchObject({ above: 25, unit: "%", condition: "25% above yesterday in 1h" });
    // 12 where there were 20: 40% less, and that is past "20% below".
    expect(await value("quiet")).toBeCloseTo(-40);
    expect(rule("quiet")).toMatchObject({ below: -20, condition: "20% below last week in 1h" });
  });
  test("held against the others of the same, and against the release before", async () => {
    expect(await value("cards")).toBeCloseTo(10);
    expect(await value("release")).toBeCloseTo(50, 0);
  });
  test("group by group, each against itself", async () => {
    expect(await value("methods")).toBeCloseTo(125);
    const past = await as(() => groupsPast(rule("methods").when, { line: 50, windowMs: 60 * MINUTE, env, at: now }));
    expect(past!.rows.map(({ name, value }) => [name, Math.round(value)])).toEqual([["card", 125]]);
  });
  test("what is in each request, what is promised, and an address", async () => {
    expect(await value("queries")).toBe(40);
    // 2 of 42 requests failed or have no word of it, of the 10% that may.
    expect(await value("promise")).toBeGreaterThan(20);
    expect(await value("address")).toBeCloseTo(50);
    expect(await value("slow")).toBe(170);
  });
  test("an order that is stuck began long before the last five minutes", async () => {
    expect(await value("stuck")).toBe(1);
  });
  test("the days behind are held against the day before each", async () => {
    const { points } = await as(() => measuredOver(rule("busy").when as Watched, { from: Math.ceil((now - 2 * 60 * MINUTE) / (60 * MINUTE)) * 60 * MINUTE - 60 * MINUTE, to: now, step: 60 * MINUTE }, env));
    expect(points.every(({ v }) => Number.isFinite(v))).toBe(true);
    expect(rule("usual")).toMatchObject({ sigma: -3, when: { below: true } });
    expect(understood(definitions).probes).toMatchObject({ address: { url } });
  });
  test("before it is in use, each says what it would do", async () => {
    const findings = await as(() => against(understood(definitions), DEFAULT_PROJECT, env, { access: localAccess() }));
    const says = Object.fromEntries(findings.map(({ at, says }) => [at, says]));
    expect(says["alerts/busy"]).toStartWith("Now 50%, past its limit");
    expect(says["alerts/queries"]).toStartWith("Now 40, past its limit");
    expect(says["flows/order"]).toContain("2 events in the last 7 days");
    expect(Object.keys(says).filter((at) => at.startsWith("alerts/")).length).toBe(Object.keys(said).length);
  });
});
