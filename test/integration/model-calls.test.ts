import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type BlockJson } from "../../sdk/json/index.ts";
import { personAccess } from "../../server/access/can.ts";
import { type ProjectPermission } from "../../server/access/permissions.ts";
import { asCaller } from "../../server/api/caller.ts";
import { type Actor } from "../../server/api/http.ts";
import { modelUse } from "../../server/api/model-calls.ts";
import { tracePage } from "../../server/api/trace-page.ts";
import { handleSent } from "../../server/app.ts";
import { config } from "../../server/config.ts";
import { type At, askAt } from "../../server/definitions/show.ts";
import { withShipped } from "../../server/definitions/shipped.ts";
import { ai } from "../../server/definitions/shipped/ai.ts";
import { definitionsOf } from "../../server/definitions/store.ts";
import { flushAll } from "../../server/ingest/pipeline.ts";
import { exec } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";
import { startAccounts } from "../support/new-server.ts";

/** Calls to AI models, sent by OTLP as the usual libraries do, up to the dashboard, the trace and the agents. */
const CH = process.env.CLICKHOUSE_URL;
const now = Date.now();
const moment = { env: config.alertEnvironment, from: now - 3_600_000, to: now };
const someone = (id: string, permissions: ProjectPermission[]): Actor => ({ id, name: id, through: "app", access: personAccess({ userId: id }, [{ project: "default", environments: null, permissions: new Set(permissions) }]) });
const mina = someone("mina", ["telemetry:read"]);
const support = someone("support", ["telemetry:read", "personal-data:read"]);
const as = <T>(who: Actor, run: () => T) => asCaller(who, "default", run);

const attr = (values: Record<string, string | number>) => Object.entries(values).map(([key, value]) => ({ key, value: typeof value === "number" ? { doubleValue: value } : { stringValue: value } }));
const resource = { attributes: attr({ "service.name": "shop-api", "deployment.environment.name": "production" }) };
const kept = async (path: string, body: object) => {
  const response = await handleSent(new Request(`https://vigie.example${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), "10.0.0.9");
  expect(response.status).toBe(200);
  await flushAll();
};
type Call = { at: number; took?: number; error?: string; values: Record<string, string | number> };
const spans = (trace: string, calls: Call[]) =>
  kept("/v1/traces", { resourceSpans: [{ resource, scopeSpans: [{ spans: calls.map(({ at, took = 500, error, values }, i) => ({ traceId: trace, spanId: `${trace.slice(0, 14)}0${i}`, name: "chat", kind: 3, startTimeUnixNano: `${now - 60_000 + at}000000`, endTimeUnixNano: `${now - 60_000 + at + took}000000`, attributes: attr({ "gen_ai.operation.name": "chat", "gen_ai.provider.name": "openai", "gen_ai.request.model": "gpt-5.5", "gen_ai.agent.name": "help-desk", ...values }), status: error ? { code: 2, message: error } : {} })) }] }] });
const [ASKED, LOST, OWN] = ["a", "b", "c"].map((letter) => letter.repeat(32)) as [string, string, string];
const QUESTION = JSON.stringify([{ role: "user", parts: [{ type: "text", content: "Where is my parcel? Lea, 12 rue Haute" }] }]);

/** Every panel of the dashboard, asked as the page asks it. */
async function drawn(who: Actor) {
  const manifest = await withShipped("default", definitionsOf("default").manifest);
  const board = manifest.dashboards.ai!;
  const found: Record<string, Awaited<ReturnType<typeof askAt>>> = {};
  const visit = async (block: BlockJson, at: At): Promise<void> => {
    if ("row" in block) for (const [i, one] of block.row.entries()) await visit(one, [...at, "row", i]);
    if ("ask" in block) found[`${block.title}${Object.hasOwn(found, block.title ?? "") ? " again" : ""}`] = await as(who, () => askAt("default", at, undefined, moment, who));
  };
  for (const [i, block] of board.show.entries()) await visit(block, ["dashboards", "ai", "show", i]);
  return found;
}
const valueOf = (told: Awaited<ReturnType<typeof askAt>> | undefined) => (told?.state === "measured" ? ("value" in told.data ? told.data.value : "groups" in told.data ? told.data.groups : "rows" in told.data ? told.data.rows : told.data) : told);

beforeAll(async () => {
  if (!CH) return;
  await startAccounts();
  await migrate();
}, 60_000);
afterAll(async () => {
  if (CH) await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false });
});

describe.skipIf(!CH)("calls to AI models", () => {
  test("a project that sends none has no dashboard about them", async () => {
    expect((await withShipped("nobody", definitionsOf("default").manifest)).dashboards.ai).toBeUndefined();
  });

  test("an app of V1 has them from its events", async () => {
    const event = (values: Record<string, string | number>) => ({ timeUnixNano: `${now - 60_000}000000`, body: { stringValue: "ai" }, attributes: attr({ "ai.feature": "product text", "ai.model": "small-1", "ai.tokens": 900, "ai.durationMs": 1200, ...values }) });
    await kept("/v1/logs", { resourceLogs: [{ resource, scopeLogs: [{ logRecords: [event({ "ai.costUsd": 0.02 }), event({ "ai.outcome": "failed", "ai.error": "Too busy" })] }] }] });
    const { stats, features, failures } = await as(mina, () => modelUse(moment));
    expect(stats).toEqual({ calls: 2, tokens: 1800, cost: 0.02, unpriced: 1, failed: 1 });
    expect(features).toMatchObject([{ feature: "product text", model: "small-1", calls: 2 }]);
    expect(failures).toMatchObject([{ feature: "product text", error: "Too busy" }]);
  });

  test("a call that was tried again is not lost, and one lost question counts once", async () => {
    await spans(ASKED, [
      { at: 0, error: "529 overloaded", values: { "gen_ai.input.messages": QUESTION } },
      { at: 1500, took: 2000, values: { "gen_ai.input.messages": QUESTION, "gen_ai.output.messages": '[{"role":"assistant","parts":[{"type":"text","content":"It left today."}]}]', "gen_ai.usage.input_tokens": 1000, "gen_ai.usage.output_tokens": 100, "gen_ai.response.finish_reasons": '["stop"]', "gen_ai.response.time_to_first_chunk": 0.4 } },
    ]);
    await spans(LOST, [0, 1500, 3000].map((at) => ({ at, error: "529 overloaded", values: {} })));
    await spans(OWN, [{ at: 0, values: { "gen_ai.provider.name": "ollama", "gen_ai.request.model": "own-1", "gen_ai.agent.name": "search", "gen_ai.usage.input_tokens": 50, "gen_ai.usage.output_tokens": 1024, "gen_ai.response.finish_reasons": '["length"]' } }]);
    const { stats, features, failures } = await as(mina, () => modelUse(moment));
    // The spans say it all, so the events of V1 are left out.
    expect(stats).toMatchObject({ calls: 6, tokens: 2174, failed: 1, unpriced: 1 });
    expect(stats.cost).toBeGreaterThan(0);
    expect(features.map(({ feature, calls, cost }) => [feature, calls, cost === null])).toEqual([["help-desk", 5, false], ["search", 1, true]]);
    expect(failures).toMatchObject([{ trace: LOST, error: "529 overloaded" }]);
  });

  test("the dashboard answers every panel, for someone who may not see who people are", async () => {
    const found = await drawn(mina);
    expect(Object.entries(found).filter(([, { state }]) => state !== "measured").map(([title, told]) => [title, told])).toEqual([]);
    expect(valueOf(found.Calls)).toBe(6);
    expect(valueOf(found["Tried again"])).toBe(3);
    expect(valueOf(found["Never answered"])).toBe(1);
    expect(valueOf(found["Slowest 5%"])).toBeGreaterThan(500);
    expect(valueOf(found["Cost by model"])).toMatchObject([{ by: { model: "gpt-5.5" } }, { by: { model: "own-1" }, value: null }]);
    expect(valueOf(found["Never answered again"])).toMatchObject([{ agent: "help-desk", model: "gpt-5.5", reason: "529 overloaded", trace: LOST }]);
    expect(valueOf(found["Cut short or refused"])).toMatchObject([{ agent: "search", stop: "cut short", wrote: 1024 }]);
    // A model without a price is no line at zero.
    expect(JSON.stringify(valueOf(found["Cost again"]))).not.toContain("own-1");
  });

  test("the trace names each call, and shows what was said only to who may read it", async () => {
    const page = await as(support, () => tracePage({ id: ASKED, env: config.alertEnvironment }));
    expect(page.steps.map(({ name }) => name)).toEqual(["gpt-5.5", "gpt-5.5 answers"]);
    expect(JSON.stringify(page.steps)).toContain("12 rue Haute");
    const hidden = JSON.stringify(await as(mina, () => tracePage({ id: ASKED, env: config.alertEnvironment })));
    expect(hidden).toContain("gpt-5.5 answers");
    expect(hidden).not.toMatch(/rue Haute|It left today/);
  });

  test("a dashboard of the project by the same name wins", async () => {
    const { manifest } = definitionsOf("default");
    const own = { title: "Ours", show: [] };
    expect((await withShipped("default", { ...manifest, dashboards: { ai: own } as never })).dashboards.ai).toBe(own as never);
    expect(ai).toHaveLength(2);
  });
});
