/** The events of the requests as they leave: every field with its kind, and never more in memory than was meant while Vigie is away. */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { recordsTo } from "../../sdk/records.ts";

let got: { url: string; body: any }[];
let answer: number;
let server: Bun.Server<undefined>;
beforeEach(() => {
  [got, answer] = [[], 200];
  server = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(request) {
    const body = await request.json();
    if (answer === 200) got.push({ url: new URL(request.url).pathname, body });
    return Response.json({}, { status: answer });
  } });
});
afterEach(() => server.stop(true));
const opened = () => recordsTo({ url: `http://127.0.0.1:${server.port}/`, service: "shop", release: "1.2" });
const all = () => got.flatMap(({ body }) => body.resourceLogs.flatMap(({ scopeLogs }: any) => scopeLogs.flatMap(({ logRecords }: any) => logRecords)));
const event = { timestamp: "2027-01-15T08:00:00.007Z", level: "info", service: "shop", environment: "production", method: "GET", path: "/orders/7", status: 200, traceId: "ab".repeat(16), spanId: "cd".repeat(8) };

test("each field has its kind, a list of several kinds is a text, and what only looks like an id says so", async () => {
  const records = opened();
  records.keep({ ...event, share: 0.5, none: null, missing: undefined, isGift: false, tags: ["a", "b"], sizes: [1, 2.5], mixed: ["a", 1], empty: {}, "say \"it\"": "a\nb", odd: Number.NaN, customer: { id: "c_1", plan: { name: "gold" } }, call() {}, traceId: "not one" });
  await records.flush();
  expect(got[0]).toMatchObject({ url: "/otlp/v1/logs", body: { resourceLogs: [{ resource: { attributes: expect.arrayContaining([{ key: "service.name", value: { stringValue: "shop" } }, { key: "deployment.environment", value: { stringValue: "production" } }, { key: "service.version", value: { stringValue: "1.2" } }]) } }] } });
  const { attributes, ...record } = all()[0];
  expect(record).toEqual({ timeUnixNano: "1800000000007000000", severityNumber: 9, severityText: "INFO", body: { stringValue: "GET /orders/7 (200)" }, spanId: "cd".repeat(8) });
  expect(Object.fromEntries(attributes.map(({ key, value }: any) => [key, value]))).toEqual({
    method: { stringValue: "GET" }, path: { stringValue: "/orders/7" }, status: { intValue: "200" }, share: { doubleValue: 0.5 }, isGift: { boolValue: false },
    tags: { arrayValue: { values: [{ stringValue: "a" }, { stringValue: "b" }] } }, sizes: { arrayValue: { values: [{ intValue: "1" }, { doubleValue: 2.5 }] } }, mixed: { stringValue: '["a",1]' }, empty: { stringValue: "{}" },
    'say "it"': { stringValue: "a\nb" }, odd: { stringValue: "NaN" }, "customer.id": { stringValue: "c_1" }, "customer.plan.name": { stringValue: "gold" }, call: {}, traceId: { stringValue: "not one" },
  });
});

test("one that cannot be written takes no other along, and nothing is thrown into the app", async () => {
  const records = opened();
  records.keep({ ...event, path: "/before" });
  expect(() => records.keep({ ...event, ids: [{ id: 7n }] })).not.toThrow();
  records.keep({ ...event, path: "/after", environment: "staging" });
  await records.flush();
  expect(all().map(({ body }) => body.stringValue)).toEqual(["GET /before (200)", "GET /after (200)"]);
  expect(got[0]!.body.resourceLogs).toHaveLength(2);
});

test("while Vigie is away the last ones wait, by their number and by their weight", async () => {
  const records = opened();
  answer = 503;
  for (let at = 0; at < 6_000; at++) records.keep({ ...event, path: `/${at}` });
  await records.flush();
  answer = 200;
  await records.flush();
  expect([all().length, all().at(-1).body.stringValue]).toEqual([5_000, "GET /5999 (200)"]);
  got = [];
  for (let at = 0; at < 100; at++) records.keep({ ...event, path: `/${at}`, note: "x".repeat(500_000) });
  await records.flush();
  expect(all().length).toBeWithin(10, 17);
  expect(all().at(-1).body.stringValue).toBe("GET /99 (200)");
});

test("one that is huge is cut, or left out, and takes no other along", async () => {
  const records = opened();
  for (let at = 0; at < 20; at++) records.keep({ ...event, path: `/${at}` });
  records.keep({ ...event, path: "/huge", error: { message: "x".repeat(9_000_000) }, rows: Array.from({ length: 9_000 }, () => ({ note: "y".repeat(1_000) })), size: 7 });
  records.keep({ ...event, path: "/wide", ...Object.fromEntries(Array.from({ length: 90_000 }, (_, at) => [`field${at}`, at])) });
  records.keep({ ...event, path: "/after" });
  await records.flush();
  expect(all().map(({ body }) => body.stringValue)).toEqual([...Array.from({ length: 20 }, (_, at) => `GET /${at} (200)`), "GET /huge (200)", "GET /after (200)"]);
  const said = Object.fromEntries(all()[20].attributes.map(({ key, value }: any) => [key, Object.values(value)[0]]));
  expect(said).toMatchObject({ size: "7", "error.message": expect.stringMatching(/^x{20000}… \(9000000 characters\)$/), rows: expect.stringContaining('[{"note":"yyy') });
});
