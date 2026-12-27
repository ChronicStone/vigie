import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { forVigie } from "../../server/access/reading.ts";
import { issueMakeup, splitIssue } from "../../server/api/grouping.ts";
import { type Actor } from "../../server/api/http.ts";
import { issueList, issueOccurrence, issuePage } from "../../server/api/issues.ts";
import { updateIssue } from "../../server/api/reliability.ts";
import { HERE, type Origin } from "../../server/ingest/origin.ts";
import { accept, flushAll } from "../../server/ingest/pipeline.ts";
import { exec, query } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";
import { db } from "../../server/state/db.ts";
import { owner, startAccounts } from "../support/new-server.ts";

/** What failed says why, and an app that only sends traces has occurrences like any other. On a real ClickHouse. */
const CH = process.env.CLICKHOUSE_URL;
const now = Date.now();
const HOME: Origin = { ...HERE, environment: "PRD" };
const day = { env: "PRD", from: now - 86_400_000, to: now + 60_000, services: "" };
const actor: Actor = { ...owner, id: "ada", through: "app" };

type Fields = Record<string, string>;
const kv = (fields: Fields) => Object.entries(fields).map(([key, stringValue]) => ({ key, value: { stringValue } }));
const resource = (version = "1.4.0") => ({ attributes: kv({ "service.name": "api", "service.version": version }) });
const nano = (ago: number) => `${now - ago}000000`;
let sent = 0;
const line = (body: string, fields: Fields, severityText = "INFO") => accept("logs", { resourceLogs: [{ resource: resource(), scopeLogs: [{ logRecords: [{ timeUnixNano: nano(60_000 - sent++), severityText, body: { stringValue: body }, attributes: kv(fields) }] }] }] }, HOME);
type Span = { trace: string; name: string; ago?: number; fields?: Fields; thrown?: string; status?: string; version?: string };
const span = ({ trace, name, ago = 60_000, fields = {}, thrown, status, version }: Span) =>
  accept("traces", { resourceSpans: [{ resource: resource(version), scopeSpans: [{ spans: [{ traceId: trace.padEnd(32, "0"), spanId: trace.padEnd(16, "0"), name, kind: 2, startTimeUnixNano: nano(ago), endTimeUnixNano: nano(ago - 40), status: { code: thrown || status !== undefined ? 2 : 1, message: status ?? "" }, attributes: kv(fields), events: thrown ? [{ name: "exception", timeUnixNano: nano(ago), attributes: kv({ "exception.type": "PriceError", "exception.message": thrown }) }] : [] }] }] }] }, HOME);
const why = async (table = "logs", said = "LogAttributes['why']") => (await flushAll(), (await query<{ why: string }>(`SELECT ${said} AS why FROM ${table} ORDER BY Timestamp`)).map((row) => row.why));
const issues = () => db.query<{ fingerprint: string; message: string; why: string | null; events: number }, []>("SELECT fingerprint, message, why, events FROM issues ORDER BY events DESC").all();

beforeAll(async () => {
  if (!CH) return;
  await startAccounts();
  await migrate();
}, 60_000);
beforeEach(async () => {
  for (const table of ["issues", "issue_parts", "issue_splits", "issue_activity"]) db.exec(`DELETE FROM ${table}`);
  if (!CH) return;
  await flushAll();
  for (const table of ["logs", "spans"]) await exec(`TRUNCATE TABLE ${table}`);
});

describe.skipIf(!CH)("the priority someone gave an issue", () => {
  test("is on its page and in the list, and what Vigie supposed is not", () => forVigie(async () => {
    line("POST /orders 500", { method: "POST", "route.pattern": "/orders", status: "500", outcome: "failed", "error.name": "PriceError", "error.message": "no price for sku 12" }, "ERROR");
    await flushAll();
    const fp = issues()[0]!.fingerprint;
    const said = async () => [(await issueList(day)).rows.map(({ priority }) => priority), (await issuePage({ ...day, fp })).priority];
    expect(await said()).toEqual([[null], null]);
    updateIssue({ fp, priority: "low" }, actor);
    expect(await said()).toEqual([["low"], "low"]);
    updateIssue({ fp, priority: null }, actor);
    expect(await said()).toEqual([[null], null]);
  }));
});

describe.skipIf(!CH)("a line that failed says why", () => {
  test("from its error, the field that was refused, or how it ended", async () => {
    line("POST /orders 500", { method: "POST", "route.pattern": "/orders", status: "500", outcome: "failed", "error.name": "PriceError", "error.message": "no price for sku 12" }, "ERROR");
    line("POST /orders 422", { method: "POST", "route.pattern": "/orders", status: "422", outcome: "failed", reason: "E_VALIDATION_ERROR", "error.message": "Validation failure", invalid: "email:required, lines.0.count:min" }, "WARN");
    line("task parcels.book", { "task.kind": "parcels.book", "task.id": "t1", outcome: "failed", "taskOutcome.type": "FAILED", "taskOutcome.code": "PARCELO_DOWN" });
    line("GET /orders/9 404", { method: "GET", "route.pattern": "/orders/:id", status: "404", outcome: "failed", reason: "HTTP_404" }, "WARN");
    line("GET /orders 200", { method: "GET", "route.pattern": "/orders", status: "200", outcome: "succeeded" });
    expect(await why()).toEqual(["no price for sku 12", "Refused: email (required), lines.0.count (min)", "PARCELO_DOWN", "404 Not Found", ""]);
  });

  test("the app's own words stay, and what is masked stays masked", async () => {
    line("POST /orders 500", { status: "500", why: "The cart has no items.", "error.message": "EMPTY" }, "ERROR");
    line("POST /orders 500", { status: "500", "error.message": "Cannot reach lea@acme.example" }, "ERROR");
    const [own, masked] = await why();
    expect(own).toBe("The cart has no items.");
    expect(masked).toStartWith("Cannot reach ");
    expect(masked).not.toContain("lea@acme.example");
  });

  test("the issue keeps its name, and says nothing twice", async () => {
    line("task parcels.book failed", { "task.kind": "parcels.book", "task.id": "t1", outcome: "failed", "taskOutcome.type": "FAILED", "taskOutcome.code": "PARCELO_DOWN" });
    line("POST /orders 500", { status: "500", "error.message": "no price" }, "ERROR");
    expect(issues().map(({ message, why }) => [message, why]).toSorted()).toEqual([["no price", null], ["task parcels.book failed", null]]);
  });

  test("an issue taken apart by what it says still takes in the next one", async () => {
    const book = (id: string) => line("task parcels.book failed", { "task.kind": "parcels.book", "task.id": id, outcome: "failed", "taskOutcome.type": "FAILED", "taskOutcome.code": "PARCELO_DOWN" });
    const other = () => line("task parcels.book failed", { "task.kind": "parcels.book", "task.id": "x", outcome: "failed", "taskOutcome.type": "FAILED", "taskOutcome.code": "PARCELO_DOWN", why: "Parcelo closes at night" });
    book("a");
    other();
    await flushAll();
    const [issue] = issues();
    const { says } = await forVigie(() => issueMakeup({ fp: issue!.fingerprint, env: "PRD", from: day.from, to: day.to }));
    expect(says.map(({ message }) => message).toSorted()).toEqual(["Parcelo closes at night", "task parcels.book failed"]);
    const { fp } = splitIssue({ fp: issue!.fingerprint, message: "task parcels.book failed" }, actor);
    const before = issues().find(({ fingerprint }) => fingerprint === fp)!.events;
    book("b");
    expect(issues().find(({ fingerprint }) => fingerprint === fp)!.events).toBe(before + 1);
  });

  test("a step says what it threw", async () => {
    span({ trace: "a", name: "POST /orders", thrown: "no price" });
    span({ trace: "b", name: "GET pay.example", fields: { "error.type": "ECONNREFUSED" }, status: "" });
    span({ trace: "c", name: "GET pay.example", status: "The bank said no" });
    span({ trace: "d", name: "GET /orders" });
    expect((await why("spans", "StatusMessage")).toSorted()).toEqual(["", "ECONNREFUSED", "The bank said no", "no price"]);
  });
});

describe.skipIf(!CH)("an app that only sends traces", () => {
  const some = async () => {
    for (let i = 0; i < 6; i++) span({ trace: `bad${i}`, name: "POST /orders", ago: 50_000 - i, thrown: "no price", version: "1.5.0", fields: { "http.route": "/orders", "http.response.status_code": "500", "shop.currency": "PLN", "workspace.accountId": `acct${i}` } });
    for (let i = 0; i < 12; i++) span({ trace: `ok${i}`, name: "POST /orders", ago: 500_000 - i, version: i < 9 ? "1.4.0" : "1.5.0", fields: { "http.route": "/orders", "http.response.status_code": "201", "shop.currency": "EUR" } });
    await flushAll();
    return issues()[0]!.fingerprint;
  };

  test("each time it happened has its fields, what it said and its release", async () => {
    const fp = await some();
    const { latest } = await forVigie(() => issuePage({ ...day, fp }));
    expect(latest).toHaveLength(6);
    const one = await forVigie(() => issueOccurrence({ fp, trace: latest[0]!.trace, event: latest[0]!.event }));
    expect(one).toMatchObject({ says: "no price", version: "1.5.0", total: 1, attributes: { "shop.currency": "PLN", "http.route": "/orders" } });
    expect(Object.keys(one.attributes)).not.toContain("vigie.fingerprint");
  });

  test("its issue knows how often the work ran, since which release, and what they share", async () => {
    const page = await forVigie(async () => issuePage({ ...day, fp: await some() }));
    expect(page).toMatchObject({ errors: 6, runs: 18, since: { version: "1.5.0" } });
    expect(page.releases).toMatchObject([{ version: "1.5.0", runs: 9, errors: 6 }, { version: "1.4.0", runs: 9, errors: 0 }]);
    expect(page.common).toMatchObject([{ field: "shop.currency", value: "PLN" }, { field: "release", value: "1.5.0" }]);
  });

  test("a fix is proven by the spans", async () => {
    const fp = await some();
    db.query("UPDATE issues SET status = 'resolved', resolved_at = ? WHERE fingerprint = ?").run(now - 40_000, fp);
    for (let i = 0; i < 30; i++) span({ trace: `new${i}`, name: "POST /orders", ago: 20_000 - i, version: "1.6.0", fields: { "http.route": "/orders" } });
    await flushAll();
    const { proof } = await forVigie(() => issuePage({ ...day, fp }));
    expect(proof).toMatchObject({ runs: 30, errors: 0, release: "1.6.0" });
    expect(proof!.before).toBeCloseTo(6 / 18, 3);
  });
});
