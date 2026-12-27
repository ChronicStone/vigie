import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { ABOUT_PEOPLE, identity } from "../../server/access/personal.ts";
import { type Reading, reading } from "../../server/access/reading.ts";
import { user } from "../../server/api/backend.ts";
import { customerFile } from "../../server/api/customer.ts";
import { customerList } from "../../server/api/customers.ts";
import { dbRows } from "../../server/api/database.ts";
import { logFacet, logRows, readEvent } from "../../server/api/logs.ts";
import { runConsole } from "../../server/api/metrics.ts";
import { readTrace } from "../../server/api/traces.ts";
import { registry } from "../../server/extensions/index.ts";
import { accountFacts, accountName, accountsLike, peopleLike, peopleOf, personFacts, personName } from "../../server/lib/appdb.ts";
import { exec, query } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";
import { owner } from "../support/new-server.ts";

/** Two people at work, looked at by someone who may see who they are, and by someone who may not. */
const CH = process.env.CLICKHOUSE_URL;
const shop = { id: "default", dataKey: "" };
const seesPeople: Reading = { project: shop, environments: null, people: "shown" };
const seesAliases: Reading = { project: shop, environments: null };
const alias = (id: string, kind: "person" | "account" | "hidden" = "person") => identity(kind, id, "PRD", seesAliases);

const TRACE = "a".repeat(32);
beforeAll(async () => {
  if (!CH) return;
  await migrate();
  const event = (id: string, user: string, environment = "PRD") =>
    `('', '${environment}', now64(9), '${id}', '${TRACE}', 'api', 'info', 'GET /orders', map('method', 'GET', 'route.pattern', '/orders', 'status', '200', 'durationMs', '12', 'user.id', '${user}', 'workspace.accountId', 'acc_1', 'user.email', '${user}@x.example', 'plan', 'pro'))`;
  await exec(`INSERT INTO logs (Project, Environment, Timestamp, EventId, TraceId, ServiceName, SeverityText, Body, LogAttributes) VALUES ${[event("e1", "ada"), event("e2", "ada"), event("e3", "bo"), event("e4", "bo", "STG")].join(", ")}`);
  await exec(`INSERT INTO spans (Project, Environment, Timestamp, TraceId, SpanId, SpanName, ServiceName, SpanAttributes) VALUES ('', 'PRD', now64(9), '${TRACE}', 'b1', 'GET /orders', 'api', map('enduser.id', 'ada', 'http.route', '/orders'))`);
}, 60_000);
afterAll(async () => {
  if (CH) await exec(`DROP DATABASE IF EXISTS ${process.env.CLICKHOUSE_DATABASE ?? "vigie"} SYNC`, { withDatabase: false });
});
const window = () => ({ env: "PRD", from: Date.now() - 3_600_000, to: Date.now() + 60_000 });

describe.skipIf(!CH)("someone who may not see who people are", () => {
  test("no table with people in it is forgotten", async () => {
    const holding = await query<{ table: string; columns: string[] }>("SELECT table, groupArray(name) AS columns FROM system.columns WHERE database = currentDatabase() AND (name IN ('UserId', 'AccountId') OR match(name, '^(Log|Span)?Attributes$')) AND NOT endsWith(table, '_mv') GROUP BY table");
    const sorted = (tables: Record<string, string[]>) => Object.entries(tables).map(([table, columns]) => [table, columns.toSorted()]).toSorted();
    expect(sorted(Object.fromEntries(holding.map(({ table, columns }) => [table, columns])))).toEqual(sorted(Object.fromEntries(Object.entries(ABOUT_PEOPLE).map(([table, columns]) => [table, Object.keys(columns)]))));
  });

  test("counts the same people under other names", async () => {
    const known = await reading(seesPeople, () => customerList(window()));
    const seen = await reading(seesAliases, () => customerList(window()));
    expect(known.rows.map(({ id, requests }) => [id, requests])).toEqual([["acc_1", 3]]);
    expect(seen.rows.map(({ id, name, requests }) => [id, name, requests])).toEqual([[alias("acc_1", "account"), alias("acc_1", "account"), 3]]);
    const file = await reading(seesAliases, () => customerFile({ ...window(), of: "accounts", id: alias("acc_1", "account") }));
    expect(file.people.map(({ id, name }) => [id, name]).toSorted()).toEqual([[alias("ada"), alias("ada")], [alias("bo"), alias("bo")]].toSorted());
    await expect(reading(seesAliases, () => customerFile({ ...window(), of: "accounts", id: "acc_1" }))).rejects.toThrow("Nobody by this id");
  });

  test("learns no name from the app by an id they heard of", async () => {
    registry.identities.push({ people: async () => [{ id: "ada", name: "Ada Quill", email: "ada@quill.example", accountId: "acc_1", accountName: "North Hotel" }], accounts: async () => [{ id: "acc_1", name: "North Hotel", email: "owner@north.example", plan: "Pro" }] } as never);
    try {
      expect(await reading(seesPeople, () => customerFile({ ...window(), of: "accounts", id: "acc_1" }))).toMatchObject({ name: "North Hotel", email: "owner@north.example", plan: "Pro" });
      for (const [of, id] of [["accounts", "acc_1"], ["people", "ada"]] as const) await expect(reading(seesAliases, () => customerFile({ ...window(), of, id }))).rejects.toThrow("Nobody by this id");
      const said = reading(seesAliases, () => [personName("ada"), accountName("acc_1"), personFacts("ada"), accountFacts("acc_1"), peopleOf("acc_1"), accountsLike("north"), peopleLike("quill")]);
      expect(said).toEqual(["", "", undefined, undefined, [], [], []]);
    } finally {
      registry.identities.pop();
    }
  });

  test("follows one by their alias, and not by an id they heard of", async () => {
    expect(await reading(seesAliases, () => user({ ...window(), id: alias("ada") }))).toMatchObject({ name: alias("ada"), stats: { requests: 2 } });
    await expect(reading(seesAliases, () => user({ ...window(), id: "ada" }))).rejects.toThrow("no activity");
    const found = async (q: string) => (await reading(seesAliases, () => logRows({ ...window(), q }))).rows.length;
    expect(await found(`user.id=${alias("ada")}`)).toBe(2);
    expect([await found("user.id=ada"), await found("user.email=ada@x.example"), await found("ada@x")]).toEqual([0, 0, 0]);
    expect([await found("plan=pro"), await found("orders")]).toEqual([3, 3]);
  });

  test("sees no identity in an event, a trace, a facet, a table or a dashboard", async () => {
    const answers = await reading(seesAliases, () =>
      Promise.all([
        readEvent("e1"),
        readTrace(TRACE),
        logFacet({ ...window(), field: "user.email" }),
        dbRows({ source: "ch", table: "logs" }, owner),
        runConsole({ ...window(), sql: "SELECT UserId, LogAttributes['user.email'] AS email, count() AS n FROM logs WHERE $__timeFilter(Timestamp) GROUP BY UserId, email" }),
      ]),
    );
    for (const answer of answers) {
      expect(JSON.stringify(answer)).not.toMatch(/"ada|"bo"|"bo@|acc_1/);
      expect(JSON.stringify(answer)).toMatch(/(person|hidden)-[0-9a-f]{10}/);
    }
    expect(answers[0].attrs).toMatchObject({ "user.id": alias("ada"), "user.email": alias("ada@x.example", "hidden"), plan: "pro" });
  });

  test("sees aliases through a query inside a query, whichever way the fields travel", async () => {
    for (const inside of ["SELECT LogAttributes FROM logs", "SELECT * FROM logs", "SELECT l.LogAttributes FROM logs AS l"]) {
      const rows = await reading(seesAliases, () => query<{ who: string; email: string; plan: string }>(`SELECT DISTINCT LogAttributes['user.id'] AS who, LogAttributes['user.email'] AS email, LogAttributes['plan'] AS plan FROM (${inside} WHERE Environment = 'PRD')`));
      expect(rows.toSorted((a, b) => a.who.localeCompare(b.who)), inside).toEqual(["ada", "bo"].map((id) => ({ who: alias(id), email: alias(`${id}@x.example`, "hidden"), plan: "pro" })).toSorted((a, b) => a.who.localeCompare(b.who)));
    }
  });

  test("sees aliases however a query names its table, and in every column of it", async () => {
    const whole = "Environment = 'PRD'";
    const wrong: string[] = [];
    for (const sql of [
      `SELECT UserId FROM \`logs\` WHERE ${whole}`,
      `SELECT UserId FROM "logs" WHERE ${whole}`,
      `SELECT l.UserId FROM "logs" AS "l" WHERE ${whole}`,
      `SELECT l.UserId FROM logs l WHERE ${whole}`,
      `SELECT UserId FROM/**/logs WHERE ${whole}`,
      `SELECT l.UserId FROM (SELECT 1 AS one) AS o, logs AS l WHERE ${whole}`,
      `SELECT l.UserId FROM (SELECT 1 AS one) AS o, \`logs\` AS l WHERE ${whole}`,
      `SELECT l.UserId FROM spans AS s JOIN "logs" AS l ON s.TraceId = l.TraceId WHERE l.${whole}`,
      `WITH each AS (SELECT * FROM "logs") SELECT UserId FROM each WHERE ${whole}`,
      `SELECT * FROM logs WHERE ${whole}`,
      `SELECT *, LogAttributes['plan'] AS plan FROM logs WHERE ${whole}`,
      `SELECT l.*, LogAttributes['plan'] AS plan FROM logs AS l WHERE ${whole}`,
      `SELECT COLUMNS('Attributes'), LogAttributes['plan'] AS plan, UserId FROM logs WHERE ${whole}`,
    ]) {
      const text = await reading(seesAliases, () => runConsole({ ...window(), sql })).then(({ rows }) => JSON.stringify(rows), (error: Error) => `refused: ${error.message}`);
      if (!/person-[0-9a-f]{10}/.test(text) || /"ada|"bo"|"bo@|acc_1/.test(text)) wrong.push(`${sql} gave ${text.slice(0, 120)}`);
    }
    expect(wrong).toEqual([]);
  });

  test("is refused what would get around the aliases", async () => {
    const wrong: string[] = [];
    for (const sql of [
      "SELECT StoredLogAttributes['user.id'] AS who, LogAttributes['plan'] AS plan FROM logs",
      "SELECT UserId FROM merge(currentDatabase(), '^logs$')",
      "SELECT UserId FROM (SELECT 1 AS one) AS o, merge(currentDatabase(), '^logs$') AS l",
      "SELECT UserId FROM \"l\\x6fgs\"",
      "SELECT 'ada' IN logs AS found",
    ]) {
      const text = await reading(seesAliases, () => runConsole({ ...window(), sql })).then(({ rows }) => JSON.stringify(rows), () => "refused");
      if (text !== "refused") wrong.push(`${sql} gave ${text.slice(0, 120)}`);
    }
    expect(wrong).toEqual([]);
  });

  test("is never told the key behind the aliases, not even by a query that fails", async () => {
    const wrong = await reading(seesAliases, () => runConsole({ ...window(), sql: "SELECT nothing FROM logs" })).catch((error: Error) => error.message);
    expect(wrong).toEndWith("This could not be read. The server's log says why.");
    const typed = await reading(seesPeople, () => runConsole({ ...window(), sql: "SELECT nothing FROM logs" })).catch((error: Error) => error.message);
    expect(typed).toContain("nothing");
  });

  test("sees who people are in the environments where they may", async () => {
    const inTest: Reading = { ...seesAliases, people: new Set(["STG"]) };
    const people = await reading(inTest, () => query<{ who: string }>("SELECT DISTINCT concat(Environment, ' ', UserId) AS who FROM logs ORDER BY who"));
    expect(people.map(({ who }) => who)).toEqual([...[`PRD ${alias("ada")}`, `PRD ${alias("bo")}`].sort(), "STG bo"]);
  });
});
