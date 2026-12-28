/** What is known around one line of the logs and is not written in it. Everything here is invented. */
import { beforeAll, describe, expect, test } from "bun:test";
import { forVigie } from "../../server/access/reading.ts";
import { lineAbout, lineCode } from "../../server/api/line-about.ts";
import { HERE } from "../../server/ingest/origin.ts";
import { accept, flushAll } from "../../server/ingest/pipeline.ts";
import { query } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";
import { startAccounts } from "../support/new-server.ts";

const CH = process.env.CLICKHOUSE_URL;
const NOW = Date.now();
const MINUTE = 60_000;
const kv = (fields: Record<string, string>) => Object.entries(fields).map(([key, stringValue]) => ({ key, value: { stringValue } }));
/** One line, `before` minutes ago, and how it is found again. */
const line = (says: string, before: number, fields: Record<string, string>, traceId = "") =>
  accept("logs", { resourceLogs: [{ resource: { attributes: kv({ "service.name": "shop-api", "service.version": "v7" }) }, scopeLogs: [{ logRecords: [{ timeUnixNano: `${NOW - before * MINUTE}000000`, severityText: "INFO", body: { stringValue: says }, traceId, attributes: kv(fields) }] }] }] }, { ...HERE, environment: "PRD" });
const call = (route: string, status: string, durationMs: string) => ({ method: "GET", path: route, "route.pattern": route, status, durationMs });
const of = async (says: string) => (await query<{ id: string }>("SELECT EventId AS id FROM logs WHERE Body = {says:String}", { params: { says } }))[0]!;
const about = async (says: string) => forVigie(async () => lineAbout(await of(says)));

beforeAll(async () => {
  if (!CH) return;
  await startAccounts();
  await migrate();
  // A route at 20 ms all day long, one call of it that took a second, and one seen only once.
  for (let i = 0; i < 12; i++) line(`cart ${i}`, 30 + i, call("/v1/cart", "200", "20"));
  line("slow cart", 5, { ...call("/v1/cart", "200", "1000"), "user.id": "usr_ada" });
  line("first call", 5, call("/v1/rare", "200", "7"));
  for (let i = 0; i < 3; i++) line(`gone ${i}`, 10 + i, call("/v1/cart", "404", "3"));
  // A job that fails at once, and otherwise takes 400 ms.
  const job = { "task.kind": "receipts.email", "task.id": "t", "task.attempt": "1" };
  for (let i = 0; i < 8; i++) line(`sent ${i}`, 20 + i, { ...job, "task.id": `t${i}`, outcome: "success", durationMs: "400" });
  for (let i = 0; i < 9; i++) line(`not sent ${i}`, 10 + i, { ...job, "task.id": `u${i}`, outcome: "failed", durationMs: "2" });
  for (let i = 0; i < 2; i++) line(`thrown ${i}`, 3 + i, { "error.name": "CardRefused", "error.message": "Card refused", "error.stack": "CardRefused: Card refused\n    at pay (/app/src/pay.ts:12:9)" });
  line("Starting", 2, {});
  await flushAll();
}, 60_000);

describe.skipIf(!CH)("what is known of a line", () => {
  test("how long its route usually takes, how many in the hour before it, and who it was for", async () => {
    const told = await about("slow cart");
    expect(told.usual).toBeCloseTo(20, 0);
    expect(told.same).toEqual({ as: "route", n: 16, hours: 1 });
    expect(told.who).toEqual({ field: "user.id", id: "usr_ada", name: "usr_ada" });
    expect(told.time).toBeNull();
  });

  test("nothing is usual with too few to compare with", async () => {
    expect(await about("first call")).toMatchObject({ usual: null, same: { as: "route", n: 1 }, who: null });
  });

  test("a refused request counts the same answers, itself among them, and none that came after it", async () => {
    expect((await about("gone 0")).same).toEqual({ as: "answer", n: 3, hours: 168 });
    expect((await about("gone 2")).same).toEqual({ as: "answer", n: 1, hours: 168 });
  });

  test("a job is compared with the ones that ended well", async () => {
    expect((await about("not sent 0")).usual).toBeCloseTo(400, -1);
  });

  test("an error counts with its issue, and its code is not invented when Vigie does not have it", async () => {
    expect((await about("thrown 0")).same).toMatchObject({ as: "error", n: 2 });
    expect(await forVigie(async () => lineCode(await of("thrown 0")))).toBeNull();
  });

  test("a plain line has nothing around it", async () => {
    expect(await about("Starting")).toEqual({ usual: null, same: null, who: null, time: null });
    await expect(forVigie(() => lineAbout({ id: "never" }))).rejects.toThrow();
  });
});
