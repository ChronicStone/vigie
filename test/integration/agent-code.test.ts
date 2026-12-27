/** An agent that has the repository of one app, and asks Vigie where to look in it. */
import { beforeAll, expect, test } from "bun:test";
import { agentAccess } from "../../server/access/can.ts";
import { type ProjectPermission } from "../../server/access/permissions.ts";
import { type Actor } from "../../server/api/http.ts";
import { HERE } from "../../server/ingest/origin.ts";
import { accept, flushAll } from "../../server/ingest/pipeline.ts";
import { exec } from "../../server/lib/clickhouse.ts";
import { call } from "../../server/mcp/gate.ts";
import { type Tool } from "../../server/mcp/tool.ts";
import { findTool } from "../../server/mcp/tools/find.ts";
import { nowTool } from "../../server/mcp/tools/now.ts";
import { openTool } from "../../server/mcp/tools/open.ts";
import { migrate } from "../../server/schema.ts";
import { db } from "../../server/state/db.ts";
import { startAccounts } from "../support/new-server.ts";

const CH = process.env.CLICKHOUSE_URL;
const kv = (of: Record<string, string>) => Object.entries(of).map(([key, stringValue]) => ({ key, value: { stringValue } }));
const at = `${Date.now() - 60_000}000000`;
const HOME = { ...HERE, environment: "PRD" };
const said = 'column "label" of relation "products" does not exist';
const TRACE = "c".repeat(32);

const fails = (service: string, message: string, stack: string, more: Record<string, string> = {}, traceId = "") =>
  accept("logs", { resourceLogs: [{ resource: { attributes: kv({ "service.name": service }) }, scopeLogs: [{ logRecords: [{ timeUnixNano: at, severityText: "ERROR", body: { stringValue: message }, traceId, attributes: kv({ method: "PATCH", path: "/products/lamp", "route.pattern": "/products/:slug", "route.name": "ProductsController.rename", status: "500", outcome: "failed", "error.name": "Error", "error.message": message, "error.stack": stack, ...more }) }] }] }] }, HOME);

let agents = 0;
const ask = async (tool: Tool, args: object, rights: ProjectPermission[] = ["telemetry:read"]) => {
  const grantId = `reader${++agents}`;
  const held = [{ project: "default", environments: null, permissions: new Set(rights) }];
  const actor: Actor = { id: grantId, name: "Assistant", through: "mcp", access: agentAccess({ userId: "ada", grantId, clientId: "c" }, held, held) };
  return JSON.parse((await call(tool, { environment: "PRD", ...args }, actor)).text) as { vigie: { next?: string; notes?: string[] }; data: any; error?: { says: string } };
};

beforeAll(async () => {
  if (!CH) return;
  await startAccounts();
  await migrate();
  for (const table of ["issues", "issue_parts", "issue_splits", "issue_activity"]) db.exec(`DELETE FROM ${table}`);
  for (const table of ["logs", "spans"]) await exec(`TRUNCATE TABLE ${table}`);
  fails("shop", "no card", "Error: no card\n    at ProductsService.pay (/srv/shop/src/products/products.service.ts:42:32)\n    at next (/srv/shop/node_modules/router/index.js:9:1)");
  fails("office", said, "", {}, TRACE);
  const step = (spanId: string, parentSpanId: string, name: string, kind: number, attributes: Record<string, string>, message = "") => ({ traceId: TRACE, spanId, parentSpanId, name, kind, startTimeUnixNano: at, endTimeUnixNano: at, status: { code: 2, message }, attributes: kv(attributes) });
  const root = "a".repeat(16);
  accept("traces", { resourceSpans: [{ resource: { attributes: kv({ "service.name": "office" }) }, scopeSpans: [{ spans: [
    step(root, "", "PATCH /products/:slug", 2, { "http.request.method": "PATCH", "http.route": "/products/:slug", "http.response.status_code": "500" }),
    step("b".repeat(16), root, "pg.query:UPDATE shop", 3, { "db.system.name": "postgresql", "server.address": "db.internal", "db.query.text": "update products set label = $1" }, said),
    step("d".repeat(16), root, "pg-pool.connect", 3, { "db.system.name": "postgresql", "server.address": "db.internal" }, said),
  ] }] }] }, HOME);
  await flushAll();
}, 60_000);

test.skipIf(!CH)("it asks for the issues of its app, and each names the app it is of", async () => {
  expect((await ask(nowTool, {})).data.new.map(({ service }: { service: string }) => service).toSorted()).toEqual(["office", "shop"]);
  expect((await ask(findTool, { what: "issues", query: "service=shop" })).data).toMatchObject([{ service: "shop", says: "Error: no card" }]);
  expect((await ask(findTool, { what: "issues", query: "release=1.2" })).error!.says).toBe("Issues are found by words, state and service, not by version.");
});

test.skipIf(!CH)("where nothing fails, it is told where something does, if it may read there", async () => {
  const there = await ask(nowTool, { environment: "STG" });
  expect([there.data.says, there.vigie.notes]).toEqual([expect.any(String), ['2 new issues in PRD. Ask with environment "PRD".']]);
});

test.skipIf(!CH)("the issue says the file and the line, and names no tool that this agent has not", async () => {
  const [{ id }] = (await ask(findTool, { what: "issues", query: "service=shop" })).data;
  const reader = await ask(openTool, { id });
  expect(reader.data.code).toBe("src/products/products.service.ts:42");
  expect(reader.vigie.next).toBeUndefined();
  expect((await ask(nowTool, {})).vigie.next).not.toContain("judge");
  expect((await ask(openTool, { id }, ["telemetry:read", "issues:write"])).vigie.next).toContain("judge");
});

test.skipIf(!CH)("without a line of the app in the stack, the trace says the handler and the query, and the database is no provider", async () => {
  const { data } = await ask(openTool, { id: `trace:${TRACE}` });
  expect(data.handler).toBe("ProductsController.rename");
  expect(data.connected.map(({ as }: { as: string }) => as)).toEqual(["issue", "query that failed", "route"]);
  expect(data.steps.map(({ says }: { says: string }) => says).toSorted()).toEqual(["pg-pool.connect", "update products set label = $1"]);
  const fields = (await ask(openTool, { id: `trace:${TRACE}`, part: "fields" })).data.map(({ field }: { field: string }) => field);
  expect(fields).toContain("error.message");
  expect(fields.filter((field: string) => field.startsWith("vigie.") || field === "why")).toEqual([]);
});
