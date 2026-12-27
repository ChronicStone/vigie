/** A metric from two others on a real store: an hour of a small shop, after an hour in which nothing came. Everything here is invented. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { AskJson } from "../../sdk/json/index.ts";
import type { AlertRule } from "../../sdk/v1.ts";
import { localAccess, personAccess } from "../../server/access/can.ts";
import { reading } from "../../server/access/reading.ts";
import { evaluateRule } from "../../server/alerts.ts";
import { subjectOf } from "../../server/api/alerts.ts";
import { asCaller } from "../../server/api/caller.ts";
import { explore } from "../../server/api/explore.ts";
import { metricsHere } from "../../server/boards/catalog.ts";
import type { Actor } from "../../server/api/http.ts";
import { saveMetric } from "../../server/api/made-metrics.ts";
import { checkTypedRule } from "../../server/api/reliability.ts";
import type { Look } from "../../server/boards/board.ts";
import { draw } from "../../server/boards/draw.ts";
import { askOf, valueNow, valuesOver, type Watched } from "../../server/definitions/watching.ts";
import { exec } from "../../server/lib/clickhouse.ts";
import { answer, type Bounds } from "../../server/query/index.ts";
import { migrate } from "../../server/schema.ts";
import { startAccounts } from "../support/new-server.ts";

const CH = process.env.CLICKHOUSE_URL;
const HOUR = 3_600_000;
// On a quarter of an hour, as the points of a chart are.
const NOW = Math.floor(Date.now() / 900_000) * 900_000;
const hours = { env: "PRD", from: NOW - 2 * HOUR, to: NOW };
const by: Actor = { id: "ada", name: "Ada", through: "app", access: localAccess() };
const as = <T>(run: () => T) => reading("everything", run);

const time = (at: number) => `'${new Date(at).toISOString().slice(0, 23).replace("T", " ")}'`;
const line = (at: number, env: string, service: string, fields: Record<string, string | number>) => `(${time(at)}, '${env}', '${service}', 'v7', map(${Object.entries(fields).flatMap(([key, value]) => [`'${key}'`, `'${value}'`]).join(", ")}))`;
const request = (at: number, route: string, status: number, env = "PRD") => line(at, env, "shop-api", { method: "GET", "route.pattern": route, status, durationMs: status >= 500 ? 900 : 100, outcome: status >= 500 ? "failed" : "succeeded", "user.id": "u_lina" });
const job = (at: number, outcome: string) => line(at, "PRD", "shop-worker", { "task.kind": "receipt.send", operation: "task.receipt.send", outcome, durationMs: 100, "user.id": "u_lina" });
const minutes = (count: number) => Array.from({ length: count }, (_, i) => NOW - (i + 1) * 60_000 + 30_000);

beforeAll(async () => {
  if (!CH) return;
  await startAccounts();
  await migrate();
  // An hour: 120 carts, 60 payments of which 15 fail, all in its last quarter, and 40 jobs of which 4 fail. Staging has requests and no job.
  const lines = [...minutes(60).flatMap((at, i) => [request(at, "/cart", 200), request(at + 1, "/cart", 200), request(at + 2, "/pay", i < 15 ? 500 : 200), request(at, "/cart", 200, "STG")]), ...minutes(40).map((at, i) => job(at, i % 10 ? "succeeded" : "failed"))];
  await exec(`INSERT INTO logs (Timestamp, Environment, ServiceName, ServiceVersion, LogAttributes) VALUES ${lines.join(", ")}`);
}, 60_000);
afterAll(async () => { if (CH) await exec(`DROP DATABASE IF EXISTS ${process.env.CLICKHOUSE_DATABASE ?? "vigie"} SYNC`, { withDatabase: false }); });

const failed = { from: "requests", where: [{ status: { atLeast: 500 } }], measure: "count" } as const satisfies AskJson;
const all = { from: "requests", measure: "count" } as const satisfies AskJson;
const jobs = { from: "tasks", measure: "count" } as const satisfies AskJson;
const failing: AskJson = { ...failed, dividedBy: all, percent: true };

describe.skipIf(!CH)("a metric from two others", () => {
  const bounds = (env: string, sees: Bounds["sees"] = { people: "shown", sql: false }): Bounds => ({ vocabulary: { signals: {}, flows: {} }, environment: env, time: { from: hours.from, to: NOW, now: NOW }, reads: "everything", sees });
  const ask = async (asked: AskJson, env = "PRD", sees?: Bounds["sees"]) => {
    const told = await answer(asked, bounds(env, sees));
    return told.state === "measured" ? told.data : told.state === "no data" ? told.because : told.problem;
  };

  test("is one divided by the other, or less the other", async () => {
    expect(await ask({ ...failed, dividedBy: all })).toEqual({ shape: "one", value: 15 / 180, of: 180 });
    expect(await ask(failing)).toEqual({ shape: "one", value: (100 * 15) / 180, of: 180 });
    expect(await ask({ ...jobs, minus: failed })).toMatchObject({ value: 25 });
    expect(await ask({ ...failed, minus: jobs })).toMatchObject({ value: -25 });
    expect(await ask({ from: "requests", measure: { sum: "duration" }, dividedBy: jobs })).toMatchObject({ value: (15 * 900 + 165 * 100) / 40 });
  });

  test("nothing to divide by gives nothing, and a zero only where Vigie heard", async () => {
    const nobody = { from: "requests", where: [{ route: "/nobody" }], measure: "count" } as const;
    expect(await ask({ ...all, dividedBy: nobody })).toBe("nothing to divide by");
    expect(await ask({ ...nobody, dividedBy: nobody })).toBe("nothing to divide by");
    expect(await ask({ ...nobody, dividedBy: all })).toMatchObject({ value: 0 });
    // The app speaks in staging, and it ran no job there. It never sent a call: how many it made is not known.
    expect(await ask({ ...jobs, dividedBy: all }, "STG")).toMatchObject({ value: 0 });
    const calls = { from: "calls", measure: "count" } as const;
    expect(await ask({ ...calls, dividedBy: all })).not.toHaveProperty("value");
    expect(await ask({ ...all, minus: calls })).not.toHaveProperty("value");
    expect(await ask(failing, "NONE")).toBe("silent");
  });

  test("groups are ranked by what the two make, and not by the first", async () => {
    expect(await ask({ ...failing, by: ["route"] })).toMatchObject({ groups: [{ by: { route: "/pay" }, value: 25, of: 60 }, { by: { route: "/cart" }, value: 0, of: 120 }], more: false });
    expect(await ask({ ...failing, by: ["route"], top: 1 })).toMatchObject({ groups: [{ by: { route: "/pay" } }], more: true });
    expect(await ask({ ...all, minus: { ...all, where: [{ route: "/cart" }] }, by: ["route"] })).toMatchObject({ groups: [{ by: { route: "/pay" }, value: 60 }, { by: { route: "/cart" }, value: 0 }] });
  });

  test("over time, an hour without anything is a gap", async () => {
    const told = await ask({ ...failing, over: "15m" });
    if (typeof told === "string" || !("shape" in told) || told.shape !== "time") throw new Error(JSON.stringify(told));
    const values = told.series[0]!.points.map(({ value }) => value);
    expect(values.slice(0, 4)).toEqual([null, null, null, null]);
    expect(values.slice(4)).toEqual([0, 0, 0, (100 * 15) / 45]);
  });

  test("says where the mistake is, and wants one unit on both sides of a minus", async () => {
    expect(await ask({ ...failed, dividedBy: { from: "requests", where: [{ rout: "/pay" }], measure: "count" } })).toMatchObject({ at: expect.stringMatching(/^dividedBy\.where/) });
    expect(await ask({ from: "requests", measure: { avg: "duration" }, minus: all })).toHaveProperty("says");
  });

  test("a person has the same alias in both halves", async () => {
    const told = await ask({ ...jobs, dividedBy: all, by: ["user"] }, "PRD", { people: (id) => `alias of ${id.length}`, sql: false });
    expect(told).toMatchObject({ groups: [{ by: { user: "alias of 6" }, value: 40 / 180 }] });
    expect(JSON.stringify(told)).not.toContain("u_lina");
  });

  test("once it has a name, Explore, a chart and an alert show it like any other", async () => {
    await as(async () => {
      const { id } = saveMetric({ label: "Requests that fail", ask: failing }, by);
      const { metrics } = await metricsHere(hours, by);
      expect(metrics.find(({ key }) => key === id)).toMatchObject({ label: "Requests that fail", fields: expect.arrayContaining([expect.objectContaining({ id: "route", use: "split" })]) });
      const whole = await explore({ ...hours, show: id }, by);
      expect(whole).toMatchObject({ per: null, problem: null, sql: null });
      const split = await explore({ ...hours, show: id, by: "route", only: { route: "GET /pay" } }, by);
      expect(split.lines.map(({ label }) => label)).toEqual(["GET /pay"]);
      expect(Math.max(...split.lines[0]!.values.map((value) => value ?? 0))).toBe(100);

      for (const look of ["number", "lines", "bars", "top", "table"] as Look[]) {
        const { drawing } = await draw({ id: "x", title: "Failing", as: look, ask: { from: id, measure: "count", ...(look === "top" || look === "table" ? { by: ["route"] } : {}) } }, hours, by);
        expect(["nothing", "wrong"], look).not.toContain(drawing.is);
      }
    });
  });

  test("an alert on it reads the last window, its past, and what it is about", async () => {
    const rule: AlertRule = { when: { source: "question", ask: failing, atLeast: 20 }, above: 5, window: "1800s", unit: "%" };
    await as(async () => {
      checkTypedRule(rule, by, "PRD");
      expect(await valueNow(rule.when as Watched, HOUR / 2, "PRD", NOW)).toBeCloseTo((100 * 15) / 90, 5);
      const past = await valuesOver(rule.when as Watched, { from: hours.from, to: NOW, step: 900_000 }, "PRD");
      // Three failures of forty-five requests are enough requests, and an hour of nothing says nothing.
      expect(past.map(({ v }) => Math.round(v))).toEqual([0, 0, 0, 33]);
      expect(await evaluateRule({ ...rule, when: { source: "question", ask: { ...failing, dividedBy: { ...all, where: [{ route: "/nobody" }] } } } }, "PRD")).toBeNull();
      expect(subjectOf(rule.when)).toMatchObject({ measure: "Percentage" });
    });
  });

  test("written in vigie.ts, it asks the same thing", async () => {
    const said = askOf({ on: { key: "route:/pay" }, where: { outcome: "failed" }, measure: "count", dividedBy: { on: { key: "all:requests" }, measure: "count" }, percent: true, by: ["service"], when: { above: 5 }, over: "1h" });
    expect(await ask(said)).toMatchObject({ groups: [{ by: { service: "shop-api" }, value: (100 * 15) / 180, of: 180 }] });
  });

  test("what it takes to read the second half is asked too", () => {
    const reader: Actor = { id: "mina", name: "Mina", through: "app", access: personAccess({ userId: "mina" }, [{ project: "default", environments: null, permissions: new Set(["telemetry:read", "alerts:write"]) }]) };
    const rule = (dividedBy: AskJson["dividedBy"]): AlertRule => ({ when: { source: "question", ask: { ...failed, dividedBy } }, above: 1, window: "1h" });
    asCaller(reader, "default", () => {
      checkTypedRule(rule(all), reader, "PRD");
      expect(() => checkTypedRule(rule({ ...all, where: [{ user: "u_lina" }] }), reader, "PRD")).toThrow();
      expect(() => checkTypedRule(rule({ ...all, where: [{ $sql: { texts: ["1"], holes: [] } }] }), reader, "PRD")).toThrow();
    });
  });
});
