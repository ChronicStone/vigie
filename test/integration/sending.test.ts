import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type Reading, reading } from "../../server/access/reading.ts";
import { addHeartbeat, dropHeartbeat, pauseHeartbeat } from "../../server/api/heartbeats.ts";
import { type Actor, dispatch } from "../../server/api/http.ts";
import { keysPage } from "../../server/api/keys-page.ts";
import { addMarker, changeMarker, markers, removeMarker } from "../../server/api/markers.ts";
import "../../server/api/source-maps.ts";
import { evaluateRule, summaryOf } from "../../server/alerts.ts";
import { handleSent } from "../../server/app.ts";
import { config } from "../../server/config.ts";
import { watchHeartbeats } from "../../server/heartbeats.ts";
import { flushAll } from "../../server/ingest/pipeline.ts";
import { exec, insert, query } from "../../server/lib/clickhouse.ts";
import { buildOf, mapId } from "../../server/lib/map-id.ts";
import { migrate } from "../../server/schema.ts";
import { db } from "../../server/state/db.ts";
import { saveMap } from "../../server/state/source-maps.ts";
import { createToken, tokenOf } from "../../server/state/tokens.ts";
import { owner, startAccounts } from "../support/new-server.ts";

/** Everything apps send that is not OTLP, over HTTP, up to what is stored. */
const CH = process.env.CLICKHOUSE_URL;
const shop: Reading = { project: { id: "default", dataKey: "" }, environments: null, people: "shown" };
const ada: Actor = { ...owner, id: "ada", through: "app" };
const env = config.alertEnvironment;
const keyWas = config.ingest.requireKey;
const key: Record<"server" | "page" | "staging" | "deploy", string> = { server: "", page: "", staging: "", deploy: "" };

const send = async (path: string, body: string, headers: Record<string, string> = {}, method = "POST") => {
  const response = await handleSent(new Request(`https://vigie.example${path}`, { method, headers, ...(method === "POST" && { body }) }), "10.0.0.9");
  await flushAll();
  return response;
};
const asKey = (secret: string) => ({ authorization: `Bearer ${secret}` });
const event = (over: object = {}) => ({ event_id: "ec6910d77a0f4a19a1fc9239a56e47ed", timestamp: Date.now() / 1000, platform: "node", environment: "production", exception: { values: [{ type: "TypeError", value: "no card", stacktrace: { frames: [{ filename: "/app/pay.js", function: "pay", lineno: 3 }] } }] }, ...over });
const envelope = (...items: [type: string, payload: object][]) => ["{}", ...items.flatMap(([type, payload]) => [JSON.stringify({ type }), JSON.stringify(payload)])].join("\n");
const stored = (service: string) => query<{ env: string; severity: string; body: string; fingerprint: string; attributes: Record<string, string> }>("SELECT Environment AS env, SeverityText AS severity, Body AS body, Fingerprint AS fingerprint, LogAttributes AS attributes FROM logs WHERE ServiceName = {service:String} ORDER BY Timestamp, body", { params: { service } });

beforeAll(async () => {
  if (!CH) return;
  await startAccounts();
  await migrate();
  config.ingest.requireKey = true;
  key.server = createToken({ kind: "ingest", name: "Shop" }, owner).secret;
  key.staging = createToken({ kind: "ingest", name: "Till", environment: "STG" }, owner).secret;
  key.page = createToken({ kind: "browser", name: "shop-web", sites: ["https://shop.example"], perMinute: 40 }, owner).secret;
  key.deploy = createToken({ kind: "deploy", name: "CI" }, owner).secret;
}, 60_000);
afterAll(async () => {
  config.ingest.requireKey = keyWas;
  if (CH) await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false });
});

describe.skipIf(!CH)("a Sentry SDK", () => {
  test("sends an error by its DSN alone, masked like everything else, and it is an issue", async () => {
    const response = await send("/shop/api/1/envelope/", envelope(["event", event({ extra: { password: "hunter2" }, request: { url: "https://shop.example/pay?token=abc123def" } })]), { "x-sentry-auth": `Sentry sentry_version=7, sentry_key=${key.server}` });
    expect(response.status).toBe(200);
    const [row] = await stored("shop");
    expect(row).toMatchObject({ env, severity: "error", body: "TypeError: no card" });
    expect(JSON.stringify(row)).not.toMatch(/hunter2|abc123def/);
    expect(db.query("SELECT name, message, service, environment FROM issues WHERE fingerprint = ?").get(row!.fingerprint)).toEqual({ name: "TypeError", message: "no card", service: "shop", environment: env });
  });

  test("puts together what its app puts together, wherever it happens", async () => {
    const at = (file: string, fingerprint?: string[]) => ["event", event({ exception: { values: [{ type: "Refused", value: file, stacktrace: { frames: [{ filename: file, function: "f", lineno: 1 }] } }] }, fingerprint, transaction: "POST /pay" })] as [string, object];
    await send("/groups/api/1/envelope/", envelope(at("/a.js", ["payment"]), at("/b.js", ["payment"]), at("/a.js"), at("/a.js", ["{{ default }}", "eu"])), asKey(key.server));
    const [a, b, usual, eu] = (await stored("groups")).toSorted((one, two) => (one.attributes["error.fingerprint"] ?? "z").localeCompare(two.attributes["error.fingerprint"] ?? "z")).map(({ fingerprint }) => fingerprint);
    expect(new Set([a, b, usual, eu]).size).toBe(3);
    expect(db.query("SELECT DISTINCT entry FROM issues WHERE service = 'groups'").all()).toEqual([{ entry: "POST /pay" }]);
  });

  test("never writes outside what its key covers", async () => {
    expect((await send("/shop/api/1/envelope/", envelope(["event", event()]), {})).status).toBe(401);
    expect((await send("/shop/api/1/envelope/", envelope(["event", event()]), asKey(key.deploy))).status).toBe(401);
    await send("/till/api/1/envelope/", envelope(["event", event()], ["check_in", { monitor_slug: "close-day", status: "error" }]), asKey(key.staging));
    expect((await stored("till")).map(({ env }) => env)).toEqual(["STG"]);
    expect(db.query("SELECT environment, state FROM heartbeats WHERE name = 'close-day'").all()).toEqual([{ environment: "STG", state: "failed" }]);
  });

  test("gets an answer it knows for what is no envelope", async () => {
    const response = await send("/api/1/envelope/", "hello", asKey(key.server));
    expect([response.status, await response.json()]).toEqual([400, { detail: "This is not a Sentry envelope." }]);
  });
});

describe.skipIf(!CH)("a page", () => {
  const from = (origin: string) => ({ origin });
  const path = () => `/api/1/envelope/?sentry_key=${key.page}`;

  test("sends from its own site, under its own name, and no check-in", async () => {
    const response = await send(path(), envelope(["event", event({ tags: { service: "till" }, platform: "javascript" })], ["check_in", { monitor_slug: "fake", status: "ok" }]), from("https://shop.example"));
    expect([response.status, response.headers.get("access-control-allow-origin")]).toEqual([200, "*"]);
    expect(await stored("shop-web")).toHaveLength(1);
    expect(db.query("SELECT 1 FROM heartbeats WHERE name = 'fake'").get()).toBeNull();
    const otlp = { resourceLogs: [{ resource: { attributes: [{ key: "service.name", value: { stringValue: "till" } }] }, scopeLogs: [{ logRecords: [{ timeUnixNano: `${Date.now()}000000`, body: { stringValue: "page" } }] }] }] };
    expect((await send(`/v1/logs?key=${key.page}`, JSON.stringify(otlp), from("https://shop.example"))).status).toBe(200);
    expect(await stored("shop-web")).toHaveLength(2);
  });

  test("is refused from another site, from no site, and with the key of a server", async () => {
    for (const headers of [from("https://evil.example"), {}]) expect((await send(path(), envelope(["event", event()]), headers)).status).toBe(403);
    const refused = await send(`/v1/events?key=${key.server}`, "{}", from("https://shop.example"));
    expect([refused.status, ((await refused.json()) as { error: string }).error]).toEqual([403, "This key is for servers, and everyone can read what a page holds. Create a key for a browser app, in Settings."]);
    expect(refused.headers.get("access-control-allow-origin")).toBe("*");
  });

  test("asks first, and is told to wait after too many", async () => {
    expect((await send(path(), "", from("https://shop.example"), "OPTIONS")).status).toBe(204);
    const answers = [];
    for (let i = 0; i < 60; i++) answers.push(await send(path(), envelope(), from("https://shop.example")));
    const last = answers.at(-1)!;
    expect(last.status).toBe(429);
    expect(Number(last.headers.get("retry-after"))).toBeGreaterThan(0);
  });
});

describe.skipIf(!CH)("plain events", () => {
  test("arrive with their fields, and an error is an issue", async () => {
    const lines = ['{"message":"Paid","service":"cash","env":"production","orderId":7,"customer":{"plan":"pro"}}', "nope", '{"message":"boom","level":"error","service":"cash","env":"production","error":{"name":"CashError","message":"drawer stuck"}}'];
    const response = await send("/v1/events", lines.join("\n"), asKey(key.server));
    expect(await response.json()).toMatchObject({ accepted: 2, refused: [{ event: 2 }] });
    const rows = await stored("cash");
    expect(rows.map(({ severity, body }) => [severity, body]).toSorted()).toEqual([["error", "boom"], ["info", "Paid"]]);
    expect(rows.find(({ body }) => body === "Paid")!.attributes).toMatchObject({ orderId: "7", "customer.plan": "pro" });
    expect(db.query("SELECT name FROM issues WHERE service = 'cash'").all()).toEqual([{ name: "CashError" }]);
  });
});

describe.skipIf(!CH)("what the browser part of @vigiejs/web says", () => {
  const trace = "4bf92f3577b34da6a3ce929d0e0e4736";
  const agent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36 Edg/159.0.0.0";

  test("is a trace, a view and a visit, at the hour of Vigie when the clock of the phone is wrong", async () => {
    const own = createToken({ kind: "browser", name: "shop-web", sites: ["https://shop.example"], perMinute: 40 }, owner).secret;
    const wrong = Date.now() - 3 * 3_600_000;
    const events = [
      { service: "x", span: "click button \"Pay\"", trace_id: trace, span_id: "00f067aa0ba902b7", time: wrong - 400, durationMs: 300.5, calls: 1 },
      { service: "x", span: "POST /api/orders", kind: "client", trace_id: trace, span_id: "00f067aa0ba902b8", parent_id: "00f067aa0ba902b7", time: wrong - 390, durationMs: 290, failed: true, "http.request.method": "POST", "http.response.status_code": 500 },
      { service: "x", operation: "page.viewed", trace_id: trace, time: wrong - 5_000, "route.pattern": "/basket", "page.view": "aa", "page.clicks": [{ name: "button \"Pay\"", at: 4_600 }] },
    ];
    const answer = await send(`/v1/events?key=${own}&sent=${wrong}`, JSON.stringify(events), { origin: "https://shop.example", "user-agent": agent });
    expect(await answer.json()).toEqual({ accepted: 3 });
    const view = (await stored("shop-web")).find(({ attributes }) => attributes.operation === "page.viewed")!;
    expect(view.attributes).toMatchObject({ "route.pattern": "/basket", "page.browser": "Edge 159", "page.visit": expect.stringMatching(/^[\da-f]{16}$/) });
    const spans = await query<{ name: string; kind: string; parent: string; status: string; ms: number; late: number; calls: string }>("SELECT SpanName AS name, SpanKind AS kind, ParentSpanId AS parent, StatusCode AS status, Duration / 1e6 AS ms, dateDiff('second', Timestamp, now()) AS late, SpanAttributes['calls'] AS calls FROM spans WHERE TraceId = {trace:String} ORDER BY name DESC", { params: { trace } });
    expect(spans).toMatchObject([{ name: 'click button "Pay"', kind: "Internal", parent: "", status: "Unset", ms: 300.5, calls: "1" }, { name: "POST /api/orders", kind: "Client", parent: "00f067aa0ba902b7", status: "Error", ms: 290 }]);
    for (const { late } of spans) expect(late).toBeLessThan(60);
  });
});

describe.skipIf(!CH)("a key that several page apps share", () => {
  test("lets each keep its own name, however it sends, and gives its own to any other", async () => {
    const { secret } = createToken({ kind: "browser", name: "pages", sites: ["https://shop.example"], services: ["storefront", "help-centre"] }, owner);
    const from = { origin: "https://shop.example" };
    const named = (service: string) => [{ service, message: "Opened" }, { service, span: "GET /api/cart", kind: "client", trace_id: "4bf92f3577b34da6a3ce929d0e0e4737", span_id: "00f067aa0ba902b7", durationMs: 4 }];
    expect(await (await send(`/v1/events?key=${secret}`, JSON.stringify(["storefront", "help-centre", "api"].flatMap(named)), from)).json()).toEqual({ accepted: 6, says: expect.stringMatching(/^The key of this page has no service "api", so what it says is under "pages"\./) });
    const otlp = { resourceLogs: ["help-centre", "api"].map((name) => ({ resource: { attributes: [{ key: "service.name", value: { stringValue: name } }] }, scopeLogs: [{ logRecords: [{ timeUnixNano: `${Date.now()}000000`, body: { stringValue: "Said" } }] }] })) };
    await send(`/v1/logs?key=${secret}`, JSON.stringify(otlp), from);
    for (const path of ["/storefront", "/api", ""]) await send(`${path}/api/1/envelope/?sentry_key=${secret}`, envelope(["event", event({ platform: "javascript" })]), from);
    const bodies = async (service: string) => (await stored(service)).map(({ body }) => body).toSorted();
    expect(await bodies("storefront")).toEqual(["Opened", "TypeError: no card"]);
    expect(await bodies("help-centre")).toEqual(["Opened", "Said"]);
    expect(await bodies("pages")).toEqual(["Opened", "Said", "TypeError: no card", "TypeError: no card"]);
    expect(await query("SELECT ServiceName AS service FROM spans WHERE SpanName = 'GET /api/cart' ORDER BY service")).toEqual([{ service: "help-centre" }, { service: "pages" }, { service: "storefront" }]);
    expect(keysPage({ ...owner, id: "ada", through: "app" }).keys.find(({ name }) => name === "pages")!.asked).toEqual([{ name: "api", given: "pages", at: expect.any(Number) }]);
  });
  test("a key of one service gives it that one", async () => {
    const { secret } = createToken({ kind: "browser", name: "One page", sites: ["https://shop.example"], services: ["kiosk"] }, owner);
    const from = { origin: "https://shop.example" };
    expect(await (await send(`/v1/events?key=${secret}`, JSON.stringify([{ message: "Mute" }, { service: "kiosk", message: "Mine" }]), from)).json()).toEqual({ accepted: 2 });
    expect(await (await send(`/v1/events?key=${secret}`, JSON.stringify([{ service: "till", message: "Other" }]), from)).json()).toMatchObject({ says: expect.stringContaining('is under "kiosk"') });
    await send(`/api/1/envelope/?sentry_key=${secret}`, envelope(["event", event({ platform: "javascript" })]), from);
    expect((await stored("kiosk")).map(({ body }) => body).toSorted()).toEqual(["Mine", "Mute", "Other", "TypeError: no card"]);
  });
});

describe.skipIf(!CH)("source maps and releases of page apps that share a key", () => {
  test("are those of the app that the page is, even when two have the same file and the same version", async () => {
    const { secret } = createToken({ kind: "browser", name: "all-pages", sites: ["https://shop.example"], services: ["basket", "guides"] }, owner);
    for (const [service, source] of [["basket", "src/pay.ts"], ["guides", "src/read.ts"], ["all-pages", "src/wrong.ts"]] as const)
      await saveMap("default", mapId(buildOf(service, "v9"), "assets/app.js"), { version: 3, sources: [source], names: [], mappings: "AAAA" });
    const broke = (service: string) => ({ service, release: "v9", level: "error", operation: "page.failed", message: "No price", error: { name: "TypeError", message: "No price", stack: "TypeError: No price\n    at a (https://shop.example/assets/app.js:1:1)" } });
    await send(`/v1/events?key=${secret}`, JSON.stringify(["basket", "guides"].map(broke)), { origin: "https://shop.example" });
    const stackOf = async (service: string) => Object.values((await stored(service))[0]!.attributes).join("\n");
    expect(await stackOf("basket")).toContain("src/pay.ts:1");
    expect(await stackOf("guides")).toContain("src/read.ts:1");
    expect(await stored("all-pages")).toEqual([]);
  });
});

describe.skipIf(!CH)("markers", () => {
  const all = (from: number, to: number) => reading(shop, () => markers({ env, from, to }));

  test("show with releases and switches, in order, when they touch the time asked for", async () => {
    const t = Date.now() - 3_600_000;
    reading(shop, () => {
      addMarker({ title: "Orders moved", kind: "migration", at: t - 60_000, until: t + 60_000, environment: env }, ada);
      addMarker({ title: "Spring sale", kind: "campaign", at: t - 50_000_000, until: t - 40_000_000 }, ada);
      addMarker({ title: "Elsewhere", at: t, environment: "STG" }, ada);
    });
    db.query("INSERT INTO deployments (project_id, service, environment, version, at, declared_by, made_by) VALUES ('default', 'shop', ?, '9', ?, 'CI', ?)").run(env, t + 1_000, JSON.stringify({ commit: "abc", author: "ada" }));
    await insert("switch_changes", JSON.stringify({ Id: "s1", Environment: env, Key: "new-cart", Enabled: 1, PreviousEnabled: 0, Reason: "ready", UserId: "u1", CreatedAt: t + 2_000 }));
    const seen = await all(t, t + 10_000);
    expect(seen.map(({ kind, title, by }) => [kind, title, by])).toEqual([["migration", "Orders moved", "Ada"], ["release", "shop 9", "ada"], ["config", "new-cart turned on", "u1"]]);
    expect(seen[1]).toMatchObject({ commit: "abc", id: null });
  });

  test("come from a CI that may read nothing, and it ends its own", async () => {
    const ci: Actor = { ...tokenOf(key.deploy)!, through: "api" };
    const post = async (path: string, body: object) => {
      const url = new URL(`https://vigie.example${path}`);
      return dispatch(new Request(url, { method: "POST", body: JSON.stringify(body) }), url, ci);
    };
    const { id } = (await (await post("/api/markers", { title: "Migration 42", kind: "migration" })).json()) as { id: string };
    expect((await post("/api/markers/end", { id })).status).toBe(200);
    expect(db.query<{ until: number }, [string]>("SELECT until FROM markers WHERE id = ?").get(id)!.until).toBeGreaterThan(0);
    const where = async (path: string, body: object, table: string) => { expect((await post(path, body)).status).toBe(200); return db.query<{ environment: string }, []>(`SELECT environment FROM ${table} ORDER BY rowid DESC LIMIT 1`).get()!.environment; };
    expect(await where("/api/markers", { title: "Named as people do", environment: "production" }, "markers")).toBe("PRD");
    expect(await where("/api/deployments", { service: "shop", version: "10", environment: "Staging" }, "deployments")).toBe("STG");
    for (const [body, says] of [[{}, "title"], [{ title: "x", url: "javascript:alert(1)" }, "starts with https://"], [{ title: "x", at: "soon" }, "not a date"], [{ title: "x", at: 5, until: 1 }, "end before"], [{ title: "x", kind: "party" }, "kind"]] as const) {
      const refused = await post("/api/markers", body);
      expect([refused.status, ((await refused.json()) as { error: string }).error]).toEqual([400, expect.stringContaining(says)]);
    }
    expect((await post("/api/markers/end", { id: "none" })).status).toBe(404);
    const reader: Actor = { ...tokenOf(createToken({ kind: "mcp", name: "Reader" }, owner).secret)!, through: "api" };
    expect(() => reading(shop, () => changeMarker({ id, title: "Mine" }, reader))).toThrow("does not exist");
    reading(shop, () => changeMarker({ id, title: "Migration 43", until: null }, ada));
    expect(db.query("SELECT title, until FROM markers WHERE id = ?").get(id)).toEqual({ title: "Migration 43", until: null });
    reading(shop, () => removeMarker({ id }, ada));
    expect(db.query("SELECT action FROM audit_event WHERE target_id = ? ORDER BY id").all(id)).toEqual(["Added a marker", "Changed a marker", "Changed a marker", "Deleted a marker"].map((action) => ({ action })));
  });
});

describe.skipIf(!CH)("a heartbeat", () => {
  test("fires its alert when it fails, and stops when it runs again", async () => {
    const { id, address } = reading(shop, () => addHeartbeat({ name: "backup", environment: env, plan: { cron: "0 3 * * *", timezone: "UTC" } }, ada));
    const path = new URL(address).pathname;
    const rule = JSON.parse(db.query<{ rule: string }, []>("SELECT rule FROM alerts WHERE name = 'backup'").get()!.rule);
    const down = async () => {
      watchHeartbeats();
      await flushAll();
      return reading(shop, () => evaluateRule(rule, env));
    };
    expect((await send(path, "")).status).toBe(200);
    expect(await down()).toBe(0);
    expect((await send(`${path}/fail`, "", {}, "GET")).status).toBe(200);
    await Bun.sleep(5);
    expect(await down()).toBe(1);
    expect(summaryOf(rule, 1)).toBeString();
    reading(shop, () => pauseHeartbeat({ id, paused: true }, ada));
    expect((await send(path, "")).status).toBe(404);
    reading(shop, () => dropHeartbeat({ id }, ada));
    expect(db.query("SELECT 1 FROM alerts WHERE name = 'backup'").get()).toBeNull();
  });
});

test("a release sent to the port of the apps hears where it goes", async () => {
  for (const path of ["/api/deployments", "/api/definitions/plan", "/api/source-maps"]) {
    const response = await handleSent(new Request(`https://vigie.example${path}`, { method: "POST", body: "{}" }), "10.0.0.9");
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: expect.stringContaining("the address where you open Vigie") });
  }
});
