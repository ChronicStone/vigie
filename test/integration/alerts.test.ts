import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { AlertRule } from "../../sdk/v1.ts";
import { evaluateAlerts, evaluateRule } from "../../server/alerts.ts";
import { forVigie } from "../../server/access/reading.ts";
import { alertList, alertTrial, firingsOf } from "../../server/api/alerts.ts";
import { type Actor } from "../../server/api/http.ts";
import { objectivePage } from "../../server/api/objectives.ts";
import { createAlert, createProductionRule, deleteAlert, deleteProductionRule } from "../../server/api/reliability.ts";
import { runCheck } from "../../server/api/uptime.ts";
import { worthWatching } from "../../server/api/worth-watching.ts";
import { config } from "../../server/config.ts";
import { registry } from "../../server/extensions/index.ts";
import { HERE } from "../../server/ingest/origin.ts";
import { accept, flushAll } from "../../server/ingest/pipeline.ts";
import { exec } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";
import { db } from "../../server/state/db.ts";
import { owner, startAccounts } from "../support/new-server.ts";

/** What an alert reads, on a real ClickHouse. */
const CH = process.env.CLICKHOUSE_URL;
const MIN = 60_000;
const now = Date.now();
const env = config.alertEnvironment;
const actor: Actor = { ...owner, id: "ada", through: "app" };
const before = { slos: registry.catalog.slos, rules: registry.catalog.rules, alerts: registry.alerts };
const hex = (n: number, length: number) => n.toString(16).padStart(length, "0");
const kv = (fields: Record<string, string>) => Object.entries(fields).map(([key, stringValue]) => ({ key, value: { stringValue } }));
const resource = { attributes: kv({ "service.name": "api" }) };

/** One checkout: its line, and the queries under it. */
const checkouts = Array.from({ length: 40 }, (_, i) => ({ trace: hex(i + 1, 32), at: now - (i + 2) * MIN, status: i % 10 === 0 ? 500 : 200, queries: i === 3 ? 30 : 4 }));

beforeAll(async () => {
  if (!CH) return;
  await startAccounts();
  await migrate();
  const origin = { ...HERE, environment: env };
  accept("logs", { resourceLogs: [{ resource, scopeLogs: [{ logRecords: [
    ...checkouts.map(({ trace, at, status }) => ({ timeUnixNano: `${at}000000`, traceId: trace, severityText: status === 500 ? "ERROR" : "INFO", body: { stringValue: "POST /v1/orders" }, attributes: kv({ method: "POST", "route.pattern": "/v1/orders", status: String(status), durationMs: "80", reason: status === 500 ? "CARD_REFUSED" : "" }) })),
    ...Array.from({ length: 6 }, (_, i) => ({ timeUnixNano: `${now - (i + 1) * MIN}000000`, severityText: i < 2 ? "ERROR" : "WARN", body: { stringValue: "The printer refused a label" }, attributes: kv({ carrier: i % 2 ? "Parcelo" : "Postwing" }) })),
  ] }] }] }, origin);
  accept("traces", { resourceSpans: [{ resource, scopeSpans: [{ spans: checkouts.flatMap(({ trace, at, queries }, i) => Array.from({ length: queries }, (_, n) => ({ traceId: trace, spanId: hex((i + 1) * 1000 + n, 16), name: "SELECT", kind: 3, startTimeUnixNano: `${at}000000`, endTimeUnixNano: `${at + 2}000000`, attributes: kv({ "db.system": "postgresql", "db.statement": "SELECT * FROM stock WHERE id = $1" }) }))) }] }] }, origin);
  await flushAll();
}, 60_000);
afterAll(async () => {
  if (!CH) return;
  Object.assign(registry.catalog, { slos: before.slos, rules: before.rules });
  registry.alerts = before.alerts;
  await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false });
});
beforeEach(() => {
  registry.alerts = [];
  for (const table of ["alerts", "incidents", "monitors", "monitor_checks", "monitor_outages", "channels"]) db.exec(`DELETE FROM ${table}`);
});
const vigie = <T>(run: () => T) => forVigie(run);
const lines = (search: string, level?: string): AlertRule => ({ when: { source: "log-count", where: {}, search, ...(level && { level }) }, above: 3, window: "1h" });

describe.skipIf(!CH)("before anything is watched", () => {
  test("what fails already is offered first, each with a limit that the alert made of it takes as it is", async () => {
    const all = await vigie(() => worthWatching());
    expect(all.map(({ name, stands }) => [name, stands])).toEqual([["Requests fail", "untold"], ["A new error appears", "untold"], ["Requests are slow", "quiet"]]);
    expect(all[0]!.against).toMatchObject({ now: 10, goal: 2, unit: "%" });
    for (const { name, rule, against } of all) {
      const { id } = createAlert({ name, family: "Metric", rule }, actor);
      expect([name, await vigie(() => evaluateRule(rule, env, id))]).toEqual([name, against.now]);
      deleteAlert(id, actor);
    }
  });
});

describe.skipIf(!CH)("lines of the logs", () => {
  test("that nobody saw before count as none since the first line of all, so a rare one has a past", async () => {
    const { weeks } = await vigie(() => alertTrial({ rule: { ...lines("printer"), window: "5m" } }, actor));
    const from = Math.floor((checkouts.at(-1)!.at - weeks.start) / weeks.step);
    expect(weeks.values.findIndex((value) => value !== null)).toBe(from);
    expect(weeks.values.slice(from, from + 5)).toEqual([0, 0, 0, 0, 0]);
    expect(weeks.values.reduce<number>((sum, value) => sum + (value ?? 0), 0)).toBeGreaterThan(0);
  });

  test("are counted as the logs page would find them", async () => {
    const count = (rule: AlertRule) => vigie(() => evaluateRule(rule, env));
    expect(await count(lines("refused a label"))).toBe(6);
    expect(await count(lines("refused a label", "error"))).toBe(2);
    expect(await count(lines('"refused a label" carrier=Parcelo'))).toBe(3);
    expect(await count(lines("status>=500"))).toBe(4);
    expect(await count(lines("", "warn"))).toBe(4);
    expect(await count({ when: { source: "log-count", where: { reason: "CARD_REFUSED" } }, above: 1, window: "1h" })).toBe(4);
  });

  test("that nobody ever wrote are a zero, not a hole", async () => {
    const { weeks, line } = await vigie(() => alertTrial({ rule: { ...lines("the roof is on fire"), window: "5m" } }, actor, now));
    const known = weeks.values.slice(0, -1).filter((value) => value !== null);
    expect([known.length > 0, known.every((value) => value === 0)]).toEqual([true, true]);
    expect(line).toBe(3);
    expect(await vigie(() => firingsOf(lines("the roof is on fire"), now))).toEqual([]);
  });

  test("a field name cannot hold anything else", async () => {
    await expect(vigie(() => evaluateRule(lines("a'b=1"), env))).resolves.toBe(0);
  });
});

describe.skipIf(!CH)("what must hold", () => {
  beforeAll(() => {
    const total = "SELECT sum(Requests) AS v FROM req_1m WHERE Minute >= toDateTime($__from) AND Minute < toDateTime($__to) AND Environment = $__env";
    Object.assign(registry.catalog, {
      slos: [
        { id: "strict", name: "Orders work", objective: 99, total, good: total.replace("sum(Requests)", "sumIf(Requests, StatusClass < 500)") },
        { id: "loose", name: "Orders mostly work", objective: 50, total, good: total.replace("sum(Requests)", "sumIf(Requests, StatusClass < 500)") },
        { id: "silent", name: "Nothing comes", objective: 99, total: "SELECT 0 AS v", good: "SELECT 0 AS v" },
      ],
      rules: [{ id: "queries", name: "An order runs at most 20 queries", entry: { method: "POST", route: "/v1/orders" }, atMost: 20 }, { id: "once", name: "Nobody runs it", entry: { taskKind: "nothing.here" }, exactly: 1 }],
    });
  });

  const listed = async () => new Map((await vigie(() => alertList())).map((one) => [one.id, one]));

  test("those nobody is told about stand in the list, each beside its limit; one an alert watches is that alert", async () => {
    db.query("INSERT INTO alerts (id, name, family, rule) VALUES ('watched', 'Orders', 'x', ?)").run(JSON.stringify({ when: { source: "slo-burn", slo: "strict" }, above: 2, window: "1h" }));
    const all = await listed();
    expect([...all.values()].filter(({ untold }) => untold).map(({ id, stands }) => [id, stands])).toEqual([["rule:queries", "untold"], ["rule:once", "quiet"], ["budget:silent", "quiet"], ["budget:loose", "quiet"]]);
    expect(all.get("rule:queries")).toMatchObject({ sort: "each", against: { goal: 20, now: 30, noun: "query", spent: 1.5 } });
    expect(all.get("budget:loose")).toMatchObject({ sort: "kept", against: { goal: 50, now: 90, spent: 0.2 } });
    expect(all.get("budget:silent")!.against).toMatchObject({ now: null, why: "none" });
  });
  test("its page: what broke it, and how much was allowed", async () => {
    expect(await vigie(() => objectivePage({ env, id: "rule:queries" }))).toMatchObject({ sort: "rule", checked: 40, broken: 1, of: "request", last: [{ trace: checkouts[3]!.trace, n: 30 }] });
    // 4 of 40 failed where 1% may: ten times too many.
    const strict = await vigie(() => objectivePage({ env, id: "budget:strict" }));
    expect(strict).toMatchObject({ sort: "budget", now: 90, goal: 99, counted: 40 });
    expect(strict.sort === "budget" && Math.round(strict.left)).toBe(-900);
  });
  test("a share whose question fails could not be read, which is not the same as nothing to measure", async () => {
    const keep = (id: string, text: string) => db.query("INSERT INTO alerts (id, name, family, rule) VALUES (?, ?, 'x', ?)").run(id, id, JSON.stringify({ when: { source: "budget", keep: 99, ask: { from: "requests", where: [{ $sql: { texts: [text], holes: [] } }], measure: { share: { status: { below: 500 } } } } }, above: 100, window: "7d" }));
    keep("fails", "noSuchColumn > 1");
    keep("silent", "1 = 0");
    await vigie(() => evaluateAlerts());
    const all = await listed();
    expect([all.get("fails"), all.get("silent")]).toMatchObject([{ stands: "unchecked", against: { now: null } }, { stands: "quiet", against: { goal: 99, now: null, why: "none" } }]);
    db.query("DELETE FROM alerts WHERE id IN ('fails', 'silent')").run();
  });
});

describe.skipIf(!CH)("a rule an agent wrote", () => {
  test("can be deleted, unless an alert still watches it", async () => {
    const { id } = createProductionRule({ name: "One mail per run", entry: { taskKind: "mail" }, atMost: 1 }, actor);
    const added = async () => (await vigie(() => alertList())).filter(({ id, untold }) => untold && !["rule:queries", "rule:once"].includes(id) && id.startsWith("rule:")).map(({ name }) => name);
    expect(await added()).toEqual(["One mail per run"]);
    const alert = createAlert({ name: "Two mails", family: "Rule", rule: { when: { source: "rule-violation", rule: id }, above: 0, window: "1h" } }, actor);
    expect(() => deleteProductionRule(id, actor)).toThrow('The alert "Two mails" watches it');
    deleteAlert(alert.id, actor);
    deleteProductionRule(id, actor);
    expect(await added()).toEqual([]);
    expect(() => deleteProductionRule(id, actor)).toThrow("does not exist");
  });
});

describe.skipIf(!CH)("an address that stops answering", () => {
  test("fires after its minutes, tells once, and tells when it answers again", async () => {
    // Alerts of the same moment wait for each other: not here.
    Object.assign(config, { alertGroupMs: 0 });
    const told: string[] = [];
    let healthy = true;
    const site = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("Lamps", { status: healthy ? 200 : 503 }) });
    const hook = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(request) { told.push(((await request.json()) as { text: string }).text); return new Response("ok"); } });
    db.query("INSERT INTO channels (allow_private, id, kind, name, target) VALUES (1, 'c', 'slack', 'c', ?)").run(`http://127.0.0.1:${hook.port}/`);
    const { id } = createAlert({ name: "Shop does not answer", family: "Address", rule: { when: { source: "address", url: `http://127.0.0.1:${site.port}/` }, above: 2, unit: "min", window: "1m" } }, actor);
    const check = (ago: number) => runCheck(db.query<any, [string]>("SELECT * FROM monitors WHERE id = ?").get(id), Date.now() - ago * MIN);
    const state = () => db.query<{ state: string }, [string]>("SELECT state FROM alerts WHERE id = ?").get(id)!.state;
    await check(6);
    await evaluateAlerts();
    healthy = false;
    await check(1);
    await evaluateAlerts();
    expect([state(), told.length]).toEqual(["ok", 0]);
    db.query("UPDATE monitors SET found = json_set(found, '$.failingSince', ?) WHERE id = ?").run(Date.now() - 3 * MIN, id);
    await check(0);
    await evaluateAlerts();
    await evaluateAlerts();
    expect(state()).toBe("firing");
    expect(told).toHaveLength(1);
    expect(told[0]).toContain("Shop does not answer");
    healthy = true;
    await check(0);
    await evaluateAlerts();
    expect(state()).toBe("ok");
    expect(told).toHaveLength(2);
    expect(told[1]).toContain("Shop answers again: after 3 min.");
    expect(db.query<{ n: number }, []>("SELECT count(*) AS n FROM incidents WHERE ended IS NOT NULL AND notified = 1").get()!.n).toBe(1);
    void site.stop();
    void hook.stop();
  }, 30_000);
});
