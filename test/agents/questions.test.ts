/**
 * What agents asked Vigie in a month of real sessions, asked again about an invented shop (world.ts). Each question has the
 * calls a good agent makes, the facts it must come out with, and what that may cost. An answer that grows, or a question
 * that needs one more call, fails here. `was` is what the same question took in V1, where it was measured.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { SQL } from "bun";
import { type ProjectPermission } from "../../server/access/permissions.ts";
import { type buildWorld } from "./world.ts";

const CLICKHOUSE = process.env.CLICKHOUSE_URL;
/** A Postgres where a database may be created, for the questions about the app's own data. */
const POSTGRES = process.env.VIGIE_TEST_APP_DB;

type Answer = { failed: boolean; vigie: Record<string, any>; data: any; error: { says: string; fix?: string } };
type Use = (tool: string, args?: Record<string, unknown>) => Promise<Answer>;
type Budget = { calls: number; characters: number; was?: string };

let world: Awaited<ReturnType<typeof buildWorld>>;
let ask: (secret: string, method: string, params?: object) => Promise<any>;
let token: string;
/** One that may do exactly this, which no ready-made token does. */
let tokenWith: (...permissions: ProjectPermission[]) => string;
let forgetDatabase = async () => {};
const spent: { question: string; calls: string; characters: string; was: string }[] = [];

beforeAll(async () => {
  if (!CLICKHOUSE) return;
  Object.assign(process.env, { VIGIE_ENVS: "PRD,STG,DEV" });
  if (POSTGRES) process.env.VIGIE_APP_DATABASE_URL = await shopDatabase(POSTGRES);
  // Settings are read when a module loads, so these come after them.
  const [shop, { owner }, { handleMcp }, { createToken }, { authDb }] = await Promise.all([import("./world.ts"), import("../support/new-server.ts"), import("../../server/mcp.ts"), import("../../server/state/tokens.ts"), import("../../server/state/auth-db.ts")]);
  world = await shop.buildWorld();
  token = createToken({ kind: "mcp", name: "Daily scan", scope: "write" }, owner).secret;
  tokenWith = (...permissions) => {
    const { id, secret } = createToken({ kind: "mcp", name: "Outside help" }, owner);
    authDb.query("UPDATE access_grant SET role_id = 'owner' WHERE service_account_id = (SELECT service_account_id FROM token WHERE id = ?)").run(id);
    authDb.query("UPDATE token SET permissions = ? WHERE id = ?").run(JSON.stringify(permissions), id);
    return secret;
  };
  ask = async (secret, method, params = {}) => {
    const response = await handleMcp(new Request("http://localhost/mcp", { method: "POST", headers: { authorization: `Bearer ${secret}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }));
    return ((await response.json()) as { result: unknown }).result;
  };
}, 60_000);

afterAll(async () => {
  await forgetDatabase();
  if (spent.length) console.table(spent);
});

/** The app's own database. Its reader may not see passwords, as deploy/app-readonly.sql sets it up. */
async function shopDatabase(url: string) {
  const name = `shop_${process.pid}`;
  const at = (user: string) => Object.assign(new URL(url), { pathname: `/${name}`, ...(user && { username: user, password: "reads" }) }).href;
  const admin = new SQL(url);
  await admin.unsafe(`CREATE DATABASE ${name}`);
  await admin.unsafe(`CREATE ROLE ${name}_reader LOGIN PASSWORD 'reads'`);
  const shop = new SQL(at(""));
  await shop.unsafe(`
    CREATE TABLE customer (id text PRIMARY KEY, name text, password_hash text);
    CREATE TABLE purchase (id text PRIMARY KEY, "customerId" text REFERENCES customer, state text NOT NULL, paid_at timestamptz);
    INSERT INTO customer VALUES ('usr_ines', 'Inès Roche', 'never shown');
    INSERT INTO purchase SELECT 'order_' || (7776 + n), 'usr_ines', CASE WHEN n < 14 THEN 'paid' ELSE 'shipped' END, now() FROM generate_series(0, 39) n;
    GRANT SELECT ON purchase TO ${name}_reader;
    GRANT SELECT (id, name) ON customer TO ${name}_reader;`);
  await shop.close();
  forgetDatabase = async () => {
    await admin.unsafe(`DROP DATABASE ${name} WITH (FORCE)`);
    await admin.unsafe(`DROP ROLE ${name}_reader`);
    await admin.close();
  };
  return at(`${name}_reader`);
}

function question(name: string, budget: Budget, run: (use: Use) => Promise<void>, { needs = CLICKHOUSE, rights }: { needs?: string | boolean; rights?: ProjectPermission[] } = {}) {
  test.skipIf(!needs)(name, async () => {
    const secret = rights ? tokenWith(...rights) : token;
    let calls = 0;
    let characters = 0;
    await run(async (tool, args = {}) => {
      const { content, isError } = await ask(secret, "tools/call", { name: tool, arguments: args });
      calls++;
      characters += content[0].text.length;
      return { failed: Boolean(isError), ...JSON.parse(content[0].text) };
    });
    spent.push({ question: name, calls: `${calls} of ${budget.calls}`, characters: `${characters} of ${budget.characters}`, was: budget.was ?? "" });
    expect(calls, "calls").toBeLessThanOrEqual(budget.calls);
    expect(characters, "characters").toBeLessThanOrEqual(budget.characters);
  });
}
const linked = (answer: Answer, as: string): string => answer.data.connected.find((one: { as: string }) => one.as === as).id;

describe("what broke", () => {
  question("What needs someone since yesterday, and why?", { calls: 4, characters: 9_000, was: "16 calls" }, async (use) => {
    const now = await use("now");
    expect(now.data).toMatchObject({ says: "3 new issues, 1 issue that came back, 1 alert firing, 14 orders stuck and 14 jobs waiting", cameBack: [{ says: "TaxIdMissing: The customer has no tax id", state: "came back in 2.8.1" }], late: [{ stuck: 14, waitingAt: "Parcel booked", in7Days: { late: 14 } }, { says: "Jobs that something holds up", waiting: 14, blocked: [{ why: "Parcelo, silent" }] }] });
    // The same count, in the same word, as the page Flows.
    const { processes } = await world.board();
    expect(processes.map(({ stuck, late }) => ({ stuck, late }))).toEqual([{ stuck: now.data.late[0].stuck ?? 0, late: 14 }]);
    // Robots were judged by nobody yet, and are not new: they do not count.
    expect(JSON.stringify(now.data)).not.toContain("RobotRefused");

    const worst = await use("open", { id: now.data.new[0].id });
    expect(worst.data).toMatchObject({ says: "Parcelo did not answer in 30 s", times: 38, also: [{ says: "All 38 share worker worker-2" }] });
    expect((await use("judge", { id: worst.data.id, verdict: "ticket", note: "worker-2 cannot reach Parcelo" })).failed).toBe(false);
    expect((await use("now")).data.says).toBe("2 new issues, 1 issue that came back, 1 alert firing, 14 orders stuck and 14 jobs waiting");
  });

  question("Why did this request fail, and who was hit?", { calls: 1, characters: 2_500, was: "6 calls" }, async (use) => {
    const { data } = await use("open", { traceId: world.pay });
    expect(data).toMatchObject({ says: "Paynest answered 502 to the charge, and nothing caught it", sure: "certain", fix: "Try again when Paynest is back", status: 500, who: { person: { name: "Inès Roche" }, account: { name: "Atelier Roche" } } });
  });

  question("A request that does not say why it failed", { calls: 1, characters: 2_500 }, async (use) => {
    expect((await use("open", { id: world.invoice })).data.says).toContain("Taxbox");
  });

  question("A customer says they could not pay. What did they do?", { calls: 2, characters: 3_500 }, async (use) => {
    const { data } = await use("open", { id: "usr_ines" });
    expect(data.says).toBe("1 thing failed for them, in POST /orders/:id/pay");
    expect((await use("open", { id: data.connected[0].id })).data.says).toStartWith("Paynest answered 502");
  });

  question("Order order_7781 has not shipped. Where is it?", { calls: 1, characters: 2_500 }, async (use) => {
    const { data } = await use("open", { id: "order_7781" });
    expect(data.says).toMatch(/^Waiting at "Parcel booked" for 1 h \d+ min: Parcelo did not answer in 30 s$/);
    expect(data.steps.map(({ state }: { state: string }) => state)).toEqual(["done", "retrying", "pending"]);
  });

  question("An alert fired. Is it real, and what is behind it?", { calls: 2, characters: 3_500, was: "20 calls, with a wrong answer first" }, async (use) => {
    const alert = await use("open", { id: "alert:parcels-failing" });
    expect(alert.data).toMatchObject({ state: "firing", watches: { kind: "parcels.book" }, limit: "over 20%" });
    expect((await use("open", { id: linked(alert, "behind it") })).data.also[0].says).toBe("All 38 share worker worker-2");
  });

  question("Has this alarm ever been useful?", { calls: 1, characters: 2_000 }, async (use) => {
    expect(JSON.stringify((await use("open", { id: "memory-high" })).data)).toContain("in 30 days, and nobody ever acted");
  });
});

describe("what changed", () => {
  question("Is release 2.8.1 fine?", { calls: 2, characters: 6_000 }, async (use) => {
    const release = await use("compare", { a: "2.8.1" });
    expect(release.data.says).toMatch(/^GET \/orders takes 1\.\d s since 2\.8\.1, against 2\d0 ms before$/);
    expect(release.data.proof).toContain("1 fixed issue came back in 2.8.1.");
    expect((await use("open", { id: "route:GET /orders" })).data.also[0].says).toBe("38 reads of customer, asked for one at a time");
  });

  question("Did our fix of the tax id hold?", { calls: 2, characters: 3_500 }, async (use) => {
    const { data } = await use("find", { what: "issues", query: "TaxIdMissing" });
    expect(data).toMatchObject([{ state: "came back in 2.8.1" }]);
    expect((await use("open", { id: data[0].id })).data).toMatchObject({ times: 6 });
  });

  question("There was a peak of traffic yesterday. Who was it?", { calls: 1, characters: 2_000, was: "96 commands on the server, over 6 sessions" }, async (use) => {
    const at = (hours: number) => new Date(world.ago(hours * 3_600_000)).toISOString();
    expect((await use("compare", { a: `${at(27)}/${at(25)}` })).data.says).toBe("acc_crawl is new: 400 times");
  });
});

describe("what is slow, and what it costs", () => {
  question("What is slow, and which query makes it slow?", { calls: 2, characters: 3_500 }, async (use) => {
    const routes = await use("find", { what: "routes", sort: "slowest" });
    expect(routes.data[0]).toMatchObject({ says: "GET /orders" });
    expect(routes.vigie.notes[0]).toBe('Left out, because they keep a connection open on purpose and are not slow: "GET /live".');
    const { data } = await use("open", { id: routes.data[0].id });
    expect(data.also.map(({ says }: { says: string }) => says)).toEqual(["38 reads of customer, asked for one at a time", 'The slow ones wait for the query SELECT * FROM "customer" WHERE "id" = $1']);
  });

  question("How many requests an hour, and which routes fail?", { calls: 2, characters: 4_000 }, async (use) => {
    const hours = await use("query", { query: { from: "requests", measure: "count", over: "1h" }, since: "12h" });
    expect(hours.data[0].points.length).toBeGreaterThanOrEqual(12);
    const failed = await use("query", { query: { from: "requests", where: [{ status: { atLeast: 500 } }], measure: "count", by: ["route"] } });
    expect(failed.data.map(({ route }: { route: string }) => route).toSorted()).toEqual(["/invoices/:id", "/orders/:id/pay"]);
  });

  question("Which customers use us most?", { calls: 2, characters: 2_500 }, async (use) => {
    const [account] = (await use("find", { what: "accounts", sort: "most" })).data;
    expect(account).toMatchObject({ id: expect.stringMatching(/^account:/), requests: expect.any(Number) });
    expect((await use("open", { id: account.id })).data.id).toBe(account.id);
  });

  question("What does AI cost, and why did it go up?", { calls: 2, characters: 2_500 }, async (use) => {
    const { data } = await use("search_tools", { query: "ai cost" });
    expect(data).toMatchObject([{ name: "ai.usage" }]);
    expect((await use("run_tool", { name: data[0].name })).data).toMatchObject({ calls: 300, cost: "$6.00", before: { calls: 40, cost: "$0.80" }, features: [{ says: "product-texts" }] });
  });
});

describe("what the app itself knows", () => {
  question("How many paid orders have not shipped?", { calls: 4, characters: 4_000, was: "a refused column once in three queries" }, async (use) => {
    expect((await use("describe", { source: "app" })).data).toMatchObject([{ table: "customer", columns: 2 }, { table: "purchase", columns: 4 }]);
    const wrong = await use("sql", { source: "app", sql: "SELECT count(*) FROM purchase WHERE status = 'paid'" });
    expect(wrong.error).toMatchObject({ says: 'There is no column "status" in purchase.' });
    expect(wrong.error.fix).toContain("state");
    expect((await use("sql", { source: "app", sql: "SELECT count(*)::int AS n FROM purchase WHERE state = 'paid'" })).data).toEqual([{ n: 14 }]);
    // Postgres itself refuses, and the answer does not say what the column holds.
    expect((await use("sql", { source: "app", sql: "SELECT password_hash FROM customer" })).failed).toBe(true);
  }, { needs: Boolean(CLICKHOUSE && POSTGRES), rights: ["telemetry:read", "personal-data:read", "app-data:read", "app-data:sql"] });

  question("What can I ask, and with which names?", { calls: 3, characters: 7_000 }, async (use) => {
    expect(JSON.stringify((await use("describe")).data)).toContain("task_attempts");
    const { data } = await use("describe", { table: "requests" });
    expect(data.sql.columns).toContainEqual({ name: "Route", type: "LowCardinality(String)" });
    expect((await use("sql", { sql: "SELECT rout FROM requests" })).error).toEqual({ says: 'There is no column "rout" in requests.', fix: 'Did you mean "Route"?' });
  });
});

describe("what many have in common", () => {
  question("What do the logs say most, and what is new?", { calls: 2, characters: 9_000 }, async (use) => {
    const { data } = await use("run_tool", { name: "logs.patterns", arguments: {} });
    expect(data.length).toBeGreaterThan(1);
    expect(data[0]).toMatchObject({ says: expect.any(String), lines: expect.any(Number) });
    const blanks = await use("run_tool", { name: "logs.patterns", arguments: { pattern: data.find(({ says }: { says: string }) => says.includes("<"))?.says ?? data[0].says } });
    expect(blanks).toMatchObject({ failed: false, data: { says: expect.stringContaining("of this shape") } });
  });

  question("What do the slow ones have that the others have not?", { calls: 1, characters: 3_000 }, async (use) => {
    const { data, failed } = await use("run_tool", { name: "traces.apart", arguments: { slowerThan: 1_000 } });
    expect(failed).toBe(false);
    expect(data.says).toMatch(/took over 1 s/);
  });
});

describe("whether Vigie can be believed", () => {
  question("What V1 got wrong without a word", { calls: 6, characters: 9_000 }, async (use) => {
    // "query" was dropped, and ordinary requests came back as the failed ones.
    const failed = await use("find", { what: "requests", q: "status>=500", env: "prod" });
    expect(failed.data.map(({ status }: { status: number }) => status)).toEqual([500, 500]);
    expect(failed.vigie.names).toEqual(['"q" was read as "query"', '"env" was read as "environment"']);
    // "environment" was dropped, and Prod answered for Test.
    const test = await use("find", { what: "requests", environment: "test" });
    expect(test.vigie).toMatchObject({ environment: "Test", nothing: { because: "not collected" } });
    // A provider by its name said 0 calls.
    expect((await use("open", { id: "Parcelo" })).data).toMatchObject({ id: "provider:api.parcelo.example" });
    // Nothing matched, or the word was wrong?
    expect((await use("find", { what: "calls", query: "provider=Parcello" })).error).toEqual({ says: 'This app called no provider "Parcello" in 7 days.', fix: 'Did you mean "Parcelo"?' });
    expect((await use("find", { what: "requests", query: "stattus>=500" })).error.fix).toContain("status");
    expect((await use("lst")).error.says).toBe('There is no tool "lst" for you.');
  });

  question("Who am I here?", { calls: 1, characters: 1_000 }, async (use) => {
    expect((await use("run_tool", { name: "whoami" })).data).toMatchObject({ name: "Daily scan", environment: "Prod" });
  });
});

test.skipIf(!CLICKHOUSE)("everything an agent may change, changed and put back", async () => {
  const run = async (name: string, args: object) => {
    const { content, isError } = await ask(token, "tools/call", { name: "run_action", arguments: { name, arguments: args } });
    const { data, error } = JSON.parse(content[0].text);
    expect(isError ? { name, error } : name).toBe(name);
    return data;
  };
  const read = async (name: string, args: object = {}) => JSON.parse((await ask(token, "tools/call", { name: "run_tool", arguments: { name, arguments: args } })).content[0].text).data;
  const find = async (what: string, query?: string) => JSON.parse((await ask(token, "tools/call", { name: "find", arguments: { what, query } })).content[0].text).data;
  const id = `issue:${world.problem("PaymentRefused")}`;

  await run("issues.update", { id, status: "resolved", comment: "Paynest is back" });
  expect((await find("issues", "PaymentRefused"))[0].state).toBe("fixed");
  await run("issues.update", { id, status: "open", priority: "high" });
  const history = async () => (await import("../../server/state/db.ts")).db.query<{ action: string }, [string]>("SELECT action FROM issue_activity WHERE fingerprint = ? ORDER BY id DESC LIMIT 1").get(id.slice("issue:".length))?.action;
  await run("issues.update", { id, priority: null, comment: null });
  expect(await history()).toBe("Priority removed");
  const { id: mute } = await run("issues.mute", { id, why: "Known at Paynest" });
  expect((await find("issues", "PaymentRefused"))[0].state).toBe("muted");
  await run("issues.unmute", { id: mute });
  expect((await find("issues", "PaymentRefused"))[0].state).toBe("open");

  const other = `issue:${world.problem("TaxIdMissing")}`;
  expect((await run("issues.merge", { into: id, ids: [other], why: "Same cause" })).id).toBe(id);
  const makeup = await read("issues.makeup", { id: other });
  expect(makeup).toMatchObject({ id, merged: [{ says: "TaxIdMissing: The customer has no tax id" }] });
  expect(makeup.errorsSay.map(({ says }: { says: string }) => says)).toContain("The payment could not be taken");
  expect((await run("issues.split", { id, part: makeup.merged[0].part })).id).toBe(other);

  const watched = { when: { source: "task-failure-rate", kind: "parcels.book" }, above: 20, window: "15m" };
  expect((await read("alerts.preview", { watch: watched })).says).toMatch(/^It would have fired \d+ times in 7 days$/);
  const alert = (await run("alerts.create", { name: "Parcels again", watch: watched })).id;
  expect((await find("alerts", "Parcels again"))[0].state).toBe("paused");
  await run("alerts.resume", { id: alert });
  await run("alerts.update", { id: alert, name: "Parcels, once more" });
  expect((await find("alerts", "once more"))[0].state).not.toBe("paused");
  expect((await read("alerts.code", { id: alert })).code).toContain("Parcels, once more");
  await run("alerts.pause", { id: alert });
  await run("alerts.delete", { id: alert });

  // Every kind of alert is made, listed and taken away by the same tools.
  const made = async (name: string, watch: object) => (await run("alerts.create", { name, watch })).id as string;
  const inside = await made("Orders in few queries", { when: { source: "question", ask: { from: "statements", where: [{ route: "/orders" }], measure: "count", per: "request" } }, above: 20, window: "15m" });
  const shop = await made("Shop does not answer", { when: { source: "address", url: "https://shop.example" }, above: 2, window: "1m" });
  expect(JSON.stringify(await read("alerts.list", { kind: "address" }))).toContain("https://shop.example");
  for (const one of [inside, shop]) await run("alerts.delete", { id: one });
  // Those of before still do.
  await run("rules.create", { name: "Orders in few queries", entry: { route: "/orders", method: "GET" }, atMost: 20 });
  expect(JSON.stringify(await read("alerts.list", { kind: "request" }))).toContain("Orders in few queries");
  await run("monitors.delete", { id: (await run("monitors.create", { name: "Shop", url: "https://shop.example" })).monitor });

  const { incident } = await run("incidents.declare", { title: "Parcels are late", message: "Orders are safe and will leave later today.", impact: "minor" });
  await run("incidents.update", { incident, state: "resolved", message: "All parcels have left." });
  expect((await read("status_page.read")).open).toEqual([]);

  // What it draws comes back in numbers, what is never sent is not added, and what makes no sense is said with its place.
  const drafted = await run("dashboards.draft", { title: "Shop", steps: [
    { add: { title: "Busiest routes", ask: { from: "requests", measure: "count", by: ["route"], top: 3 } }, why: "Where people are." },
    { add: { title: "First paint", ask: { from: "metric:web.lcp", measure: { avg: "value" } } }, why: "How fast it opens." },
    { add: { title: "Requests", ask: { from: "requests", measure: "count" } }, beside: "Busiest routes", side: "left", why: "How many." },
    { change: { chart: "Requests", as: "bars", limit: 500 }, why: "They add up." },
  ] });
  expect(drafted.charts).toMatchObject([{ says: "Busiest routes", rows: [expect.any(Object), expect.any(Object), expect.any(Object)] }, { says: "Requests", lines: { value: { highest: expect.any(Number) } } }, { drawnAs: "bars" }]);
  expect(drafted.notAdded).toMatchObject([{ title: "First paint", from: "metric:web.lcp" }]);
  const again = (await run("dashboards.draft", { dashboard: drafted.dashboard, steps: [{ remove: { chart: "requests" }, why: "It says little." }] })).dashboard;
  expect((await read("dashboards.read", { id: again, draft: true })).charts.map(({ says }: { says: string }) => says)).toEqual(["Busiest routes"]);
  const { from: slow, value } = await run("metrics.save", { label: "Slowest answers", ask: { from: "requests", measure: { p95: "duration" } } });
  expect(slow).toBe("made:slowest-answers");
  expect(JSON.parse((await ask(token, "tools/call", { name: "query", arguments: { query: { from: slow, measure: "count" } } })).content[0].text).data.value).toBeCloseTo(value, -1);
  const refused = await ask(token, "tools/call", { name: "run_action", arguments: { name: "dashboards.draft", arguments: { dashboard: again, steps: [{ add: { title: "x", ask: { from: "requests", measure: "count", by: ["rout"] } }, why: "x" }] } } });
  expect(JSON.parse(refused.content[0].text).error).toEqual({ says: 'steps[0].add.ask.by[0]: There is no field "rout" here.', fix: 'Did you mean "route"?' });

  const { dashboard } = await run("dashboards.draft", { title: "Orders", steps: [{ add: { title: "Requests", ask: { from: "requests", measure: "count" } }, why: "To begin with." }] });
  expect((await read("dashboards.read", { id: dashboard, draft: true })).charts[0]).toMatchObject({ says: "Requests", rows: expect.any(Array) });

  await run("releases.declare", { service: "shop-worker", version: "2.8.2" });
  expect((await find("releases"))[0]).toMatchObject({ id: "release:2.8.2", state: "not seen", says: expect.stringMatching(/^Nothing was received from 2\.8\.2 since it was declared/) });
});

test.skipIf(!CLICKHOUSE)("the tools take little room before the first question", async () => {
  const { tools } = await ask(token, "tools/list");
  expect(tools.map(({ name }: { name: string }) => name)).toEqual(["now", "find", "open", "compare", "query", "describe", "sql", "judge", "search_tools", "run_tool", "run_action"]);
  // The 110 of V1 took 38,000.
  expect(JSON.stringify(tools).length).toBeLessThan(14_000);
});

test.skipIf(!CLICKHOUSE)("whoever may not know who people are reads aliases, everywhere", async () => {
  const secret = tokenWith("telemetry:read");
  const read = async (tool: string, args: object) => (await ask(secret, "tools/call", { name: tool, arguments: args })).content[0].text as string;
  const answers = await Promise.all([read("open", { id: world.pay }), read("open", { id: "order_7781" }), read("find", { what: "requests", query: "status>=500" }), read("query", { query: { from: "requests", measure: "count", by: ["user"] } }), read("compare", { a: "24h" }), read("now", {})]);
  for (const text of answers) {
    expect(text).not.toMatch(/usr_|acc_|Roche|Inès|Lenoir/);
    expect(JSON.parse(text).error).toBeUndefined();
  }
  // The same person keeps the same alias, so a story can still be followed.
  const person = JSON.parse(answers[0]!).data.who.person;
  expect(JSON.parse(await read("open", { id: person.id })).data.says).toContain("1 thing failed for them");
  expect(await read("sql", { sql: "SELECT 1" })).toContain('There is no tool \\"sql\\" for you');
});
