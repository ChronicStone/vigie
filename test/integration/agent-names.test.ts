/** An agent asks with the signals and flows a project defined, and only that project's. */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { collect } from "../../server/builder/collect.ts";
import { field, flow, logs, requests, signal, tasks } from "../../server/builder/index.ts";
import { agentAccess, personAccess } from "../../server/access/can.ts";
import { type ProjectPermission } from "../../server/access/permissions.ts";
import { reading, readingOf } from "../../server/access/reading.ts";
import { type Actor } from "../../server/api/http.ts";
import { config } from "../../server/config.ts";
import { keep } from "../../server/definitions/store.ts";
import { groupsPast } from "../../server/definitions/watching.ts";
import { HERE } from "../../server/ingest/origin.ts";
import { accept, flushAll } from "../../server/ingest/pipeline.ts";
import { exec } from "../../server/lib/clickhouse.ts";
import { call } from "../../server/mcp/gate.ts";
import { type Tool } from "../../server/mcp/tool.ts";
import { describeTool } from "../../server/mcp/tools/describe.ts";
import { queryTool } from "../../server/mcp/tools/query.ts";
import { migrate } from "../../server/schema.ts";
import { authDb } from "../../server/state/auth-db.ts";
import { db } from "../../server/state/db.ts";
import { addProject, startAccounts } from "../support/new-server.ts";

const CH = process.env.CLICKHOUSE_URL;
const kv = (of: Record<string, string>) => Object.entries(of).map(([key, value]) => ({ key, value: { stringValue: value } }));
const define = (project: string, definitions: Parameters<typeof collect>[0]) => keep(project, { manifest: collect(definitions).manifest, places: {}, by: "Lena", note: "" });

const paid = signal("order.paid", { from: logs.where({ event: "order paid" }), fields: { order: field.id("order.id"), total: field.number("order.total"), buyer: field.text("buyer.name").personal() } });

beforeAll(async () => {
  if (!CH) return;
  await startAccounts();
  await migrate();
  addProject("two");
  authDb.exec("INSERT INTO environment (project_id, key, label, protected, position) SELECT 'two', key, label, protected, position FROM environment WHERE project_id = 'default'");
  define("default", [
    paid,
    signal("order.big", { from: paid.where({ total: { above: 100 } }), fields: { gift: field.flag("order.gift") } }),
    signal("order.renamed", { from: paid, fields: { who: field.text("buyer.name") } }),
    signal("order.asked", { from: requests.where({ route: "/orders" }), fields: {} }),
    signal("order.packed", { from: signal("order.job", { from: tasks.where({ kind: "orders.pack" }), fields: {} }).where({ outcome: "succeeded" }), fields: {} }),
    flow("order.sending", { by: "order", start: paid, steps: { sent: { on: signal("order.sent", { from: logs.where({ event: "order sent" }), fields: { order: field.id("order.id") } }), within: "1m" } } }),
    flow("order", { by: "order", start: paid, steps: { again: { on: paid, within: "1h" } } }),
  ]);
  define("two", [signal("parcel.sent", { from: logs, fields: { parcel: field.id("parcel.id") } })]);
  const said = (order: string, total: string, n: number, what = "order paid") => ({ timeUnixNano: `${Date.now() - 60_000 * n}000000`, body: { stringValue: what }, attributes: kv({ operation: what, "order.id": order, "order.total": total, "buyer.name": "Ada Moreau" }) });
  accept("logs", { resourceLogs: [{ resource: { attributes: kv({ "service.name": "shop" }) }, scopeLogs: [{ logRecords: [said("o1", "12", 3), said("o2", "250", 2), said("o2", "250", 1.5, "order sent")] }] }] }, { ...HERE, environment: "PRD" });
  await flushAll();
}, 60_000);
afterAll(async () => {
  db.query("DELETE FROM definitions").run();
  if (CH) await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false });
});

let agents = 0;
const accessWith = (...rights: ProjectPermission[]) => personAccess({ userId: "ada" }, [{ project: null, environments: null, permissions: new Set(rights) }]);
const ask = async (tool: Tool, args: object, { project = "default", rights = ["telemetry:read"] }: { project?: string; rights?: ProjectPermission[] } = {}) => {
  const held = [{ project: null, environments: null, permissions: new Set<ProjectPermission>(rights) }];
  const grantId = `reader-${++agents}`;
  const actor: Actor = { id: grantId, name: "Assistant", through: "mcp", access: agentAccess({ userId: "ada", grantId, clientId: "c" }, held, held) };
  const { text } = await call(tool, { project, environment: "PRD", ...args }, actor);
  return JSON.parse(text) as { data: any; nothing?: { because: string; says: string }; vigie: any; error?: { says: string; fix?: string } };
};
const count = (from: string, where: { project?: string } = {}) => ask(queryTool as Tool, { query: { from, measure: "count" } }, where);

test.skipIf(!CH)("a question can use a signal of the project, and one made from another", async () => {
  expect((await count("order.paid")).data).toMatchObject({ value: 2 });
  expect((await count("order.big")).data).toMatchObject({ value: 1 });
});
test.skipIf(!CH)("a question can use a flow: which orders are late, and since when", async () => {
  const { data } = await ask(queryTool as Tool, { query: { from: "order.sending", where: [{ state: "stuck" }], rows: ["order", "step"] } });
  expect(data.map(({ order }: { order: string }) => order)).toEqual(["o1"]);
});
test.skipIf(!CH)("someone who sees aliases reads aliases of the people a signal names, and cannot ask whether it is them", async () => {
  const rows = { query: { from: "order.paid", rows: ["order", "buyer"] } };
  const hidden = await ask(queryTool as Tool, rows);
  expect(JSON.stringify(hidden)).toContain("o2");
  expect(JSON.stringify(hidden)).not.toContain("Moreau");
  expect(JSON.stringify(await ask(queryTool as Tool, rows, { rights: ["telemetry:read", "personal-data:read"] }))).toContain("Ada Moreau");
  expect((await ask(queryTool as Tool, { query: { from: "order.paid", where: [{ buyer: "Ada Moreau" }], measure: "count" } })).error?.says).toContain("you see aliases here");
});
test.skipIf(!CH)("nor does a signal that gives them another name and forgets the mark", async () => {
  const [list, groups] = [{ rows: ["order", "who"] }, { measure: "count", by: ["who"] }].map((asked) => ({ query: { from: "order.renamed", ...asked } }));
  for (const asked of [list, groups]) {
    const hidden = JSON.stringify(await ask(queryTool as Tool, asked!));
    expect(hidden).toContain("person-");
    expect(hidden).not.toContain("Moreau");
    expect(JSON.stringify(await ask(queryTool as Tool, asked!, { rights: ["telemetry:read", "personal-data:read"] }))).toContain("Ada Moreau");
  }
  const { data } = await ask(describeTool as Tool, { table: "order.renamed" });
  expect(data.query.fields).toContainEqual(expect.objectContaining({ name: "who", personal: expect.stringContaining("alias") }));
  // The page of an alert names the groups past its line.
  const past = await reading(readingOf(accessWith("telemetry:read"), HERE.project), () => groupsPast({ source: "question", ask: { from: "order.renamed", measure: "count", by: ["who"] } }, { line: 1, windowMs: 3_600_000, env: "PRD", at: Date.now() }));
  expect(past?.rows[0]?.name).toStartWith("person-");
});
test.skipIf(!CH)("describe lists the signals and flows of the project, with every field a question may use", async () => {
  const { data } = await ask(describeTool as Tool, {});
  const fieldsOf = (name: string) => (data.query as { from: string; fields: string }[]).find(({ from }) => from === name)?.fields.split(", ");
  expect(fieldsOf("order.paid")).toEqual(expect.arrayContaining(["order", "total", "service"]));
  expect(fieldsOf("order.big")).toEqual(expect.arrayContaining(["order", "gift"]));
  expect(fieldsOf("order")).toEqual(expect.arrayContaining(["order", "state", "waited"]));
  const one = await ask(describeTool as Tool, { table: "order.big" });
  expect(one.data.query.fields).toContainEqual(expect.objectContaining({ name: "total", kind: "number" }));
});
test.skipIf(!CH)("the names of another project do not exist here", async () => {
  expect((await count("parcel.sent")).error?.says).toContain('There is no "parcel.sent" here.');
  expect((await count("order.paid", { project: "two" })).error?.says).toContain('There is no "order.paid" here.');
  expect(JSON.stringify(await ask(describeTool as Tool, {}))).not.toContain("parcel");
  const two = JSON.stringify(await ask(describeTool as Tool, {}, { project: "two" }));
  expect(two).toContain("parcel.sent");
  expect(two).not.toContain("order.paid");
  expect((await ask(describeTool as Tool, { table: "order.paid" }, { project: "two" })).error?.says).toBe('There is no table "order.paid".');
});
test.skipIf(!CH)("an empty answer says what Vigie did not receive: requests for a signal made of requests, job runs for one made of jobs", async () => {
  const silent = async (from: string) => JSON.stringify(await ask(queryTool as Tool, { environment: "STG", query: { from, measure: "count" } }));
  expect(await silent("order.asked")).toContain("Vigie received no requests from Test");
  expect(await silent("order.packed")).toContain("Vigie received no job runs from Test");
  expect(await silent("order")).toContain("Vigie received no logs from Test");
});
