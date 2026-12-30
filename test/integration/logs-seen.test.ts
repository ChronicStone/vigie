/** What logs really carried, on a real store: the types of `vigie.log`, and what `vigie check` says of a definition. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { defineLogRenderer, money } from "../../sdk/index.ts";
import { reading } from "../../server/access/reading.ts";
import { DEFAULT_PROJECT } from "../../server/access/store.ts";
import { logRows } from "../../server/api/logs.ts";
import { handleSent } from "../../server/app.ts";
import { config } from "../../server/config.ts";
import { against } from "../../server/definitions/against.ts";
import { seenIn } from "../../server/definitions/seen.ts";
import { keep } from "../../server/definitions/store.ts";
import { understood } from "../../server/definitions/understood.ts";
import { HERE } from "../../server/ingest/origin.ts";
import { flushAll } from "../../server/ingest/pipeline.ts";
import { exec } from "../../server/lib/clickhouse.ts";
import { findTool } from "../../server/mcp/tools/find.ts";
import { openTool } from "../../server/mcp/tools/open.ts";
import { type Call } from "../../server/mcp/tool.ts";
import { migrate } from "../../server/schema.ts";
import { defined } from "../support/defined.ts";
import { owner, startAccounts } from "../support/new-server.ts";

const CH = process.env.CLICKHOUSE_URL;
const env = config.mainEnvironment;
const now = Date.now();
const as = <T>(read: () => Promise<T>) => reading({ project: HERE.project, environments: null, people: "shown" }, read);
const line = (minutes: number, message: string, more: object, level = "info") => ({ service: "shop-api", environment: env, timestamp: new Date(now - minutes * 60_000).toISOString(), level, message, ...more });
const { app } = defined(() => {
  defineLogRenderer("payment", {
    title: ({ payment }) => `${payment.provider} ${payment.status}`,
    columns: ({ payment }) => ({ Amount: payment.amount, Tries: payment.tries }),
    fields: { payment: { amount: money("EUR"), status: { bad: ["declined"] } } },
  });
  defineLogRenderer("paymnt", { title: "Never" });
});

beforeAll(async () => {
  if (!CH) return;
  await startAccounts();
  await migrate();
  keep(DEFAULT_PROJECT, { app, places: {}, by: "Ada", note: "" });
  const lines = [
    // Seldom, and long before the others.
    line(5 * 24 * 60, "an import", { import: { rows: 12, rejected: [{ line: 3, reason: "No price" }] } }),
    line(9 * 24 * 60, "too old", { forgotten: true }),
    ...Array.from({ length: 200 }, (_, n) => line(60 + n, "cart read", { cart: { items: n }, stock: { [`lamp-${1000 + n}`]: { left: n } } })),
    line(5, "asked", { payment: { provider: "stripe", status: "declined", amount: 84.5, attempts: 3 } }, "error"),
    line(4, "left alone", { payment: { provider: "stripe", amount: 12 } }),
  ];
  expect((await handleSent(new Request("http://127.0.0.1/v1/events", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(lines) }), "127.0.0.1")).status).toBe(200);
  await flushAll();
}, 60_000);
afterAll(async () => { if (CH) await exec(`DROP DATABASE IF EXISTS ${process.env.CLICKHOUSE_DATABASE ?? "vigie"} SYNC`, { withDatabase: false }); });

describe.skipIf(!CH)("what logs carry", () => {
  test("is known by its names and kinds, for seven days, however seldom it came", () => as(async () => {
    const { shape, environment } = await seenIn(env);
    expect(environment).toBe(env);
    expect(shape).toMatchObject({ cart: { items: "number" }, import: { rows: "number", rejected: [{ line: "number", reason: "string" }] }, payment: { amount: "number", attempts: "number", provider: "string", status: "string" }, stock: { "[id]": { left: "number" } } });
    expect(shape).not.toHaveProperty("forgotten");
    expect(JSON.stringify(await seenIn(env))).toBe(JSON.stringify((await seenIn(env))));
  }));
  test("is what a definition is tried on", () => as(async () => {
    const findings = (await against(understood(app), DEFAULT_PROJECT, env, owner)).filter(({ at }) => at.startsWith("logs/"));
    expect(findings).toEqual([
      { at: "logs/payment", good: true, says: "2 of the last 203 logs; for example: stripe declined" },
      { at: "logs/payment.title", good: false, says: 'Not on 1 of them, which keep their own words. The newest is "left alone": it has no payment.status.' },
      { at: "logs/payment.columns.Tries", good: false, says: expect.stringMatching(/^On none of them: payment.tries is not sent/) },
      { at: "logs/paymnt", good: false, says: 'No log of the last 7 days carries it. "payment" is carried.' },
    ]);
  }));
  test("is what the list and the page of a log draw", () => as(async () => {
    const { rows } = await logRows({ env, from: now - 3_600_000, to: now + 1000, filters: [], q: "", limit: 10 } as never);
    const [left, asked] = rows as unknown as { body: string; id: string; tells: unknown }[];
    expect([left!.body, asked!.body]).toEqual(["left alone", "stripe declined"]);
    expect(asked!.tells).toEqual([["amount", "€84.50", undefined], ["attempts", "3"]]);
  }));
  test("is what an agent reads, in the same words", async () => {
    const by: Call = { environment: env, from: now - 3_600_000, to: now + 1000, now, limit: 10, actor: owner } as never;
    const ask = async (tool: { run: (args: never, call: Call) => unknown }, args: object) => (await as(async () => tool.run(args as never, by))) as { data: Record<string, unknown>[] & Record<string, unknown> };
    const { data } = await ask(findTool, { what: "logs", query: "payment.provider:stripe" });
    expect(data.map(({ says, shows }) => [says, shows])).toEqual([["left alone", "Amount: €12.00"], ["stripe declined", "Amount: €84.50"]]);
    expect((await ask(openTool, { id: String(data[1]!.id) })).data).toMatchObject({ title: "stripe declined", shows: "Amount: €84.50" });
  });
});
