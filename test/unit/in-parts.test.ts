/** Vigie takes 16 MB in one request. Whatever an app says, nothing we send is larger, and nothing is said twice. */
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { open as openServer, sender } from "../../packages/web/src/server/send.ts";
import { exportInParts, inParts, sendInParts } from "../../sdk/in-parts.ts";
import { ms, histogram, text, vigie as defines } from "../../sdk/index.ts";
import { saw, shared } from "../../sdk/runtime.ts";
import { vigieSpans } from "../../sdk/spans.ts";
import { start } from "../../sdk/start.ts";

const MOST = 16 * 1024 * 1024;
/** 3 MB each, in letters of three bytes. */
const long = "語".repeat(1024 * 1024);
let sizes: { path: string; size: number }[];
let heard: string[];
let server: Bun.Server<undefined>;
spyOn(console, "warn").mockImplementation(() => {});
beforeEach(() => {
  [sizes, heard] = [[], []];
  server = Bun.serve({ port: 0, hostname: "127.0.0.1", maxRequestBodySize: 128 * 1024 * 1024, async fetch(request) {
    const body = await request.text();
    sizes.push({ path: new URL(request.url).pathname, size: Buffer.byteLength(body) });
    heard.push(...[...body.matchAll(/"(?:n|name)":"(one-\d+)"/g)].map(([, name]) => name!));
    return Response.json({});
  } });
});
afterEach(async () => {
  delete (globalThis as Record<symbol, unknown>)[Symbol.for("vigie.server")];
  shared().held.length = 0;
  await server.stop(true);
});
const url = () => `http://127.0.0.1:${server.port}`;
const names = Array.from({ length: 12 }, (_, i) => `one-${i}`);
const allFit = () => {
  expect(sizes.length).toBeGreaterThan(1);
  expect(Math.max(...sizes.map(({ size }) => size))).toBeLessThanOrEqual(MOST);
};

test("events of the SDK", async () => {
  const sends = start({ service: "shop", url: url(), environment: "production" });
  for (const n of names) saw("large", { n, long });
  await sends.flush();
  sends.stop();
  allFit();
  expect(heard).toEqual(names);
});

test("what the server of a page says", async () => {
  delete process.env.VIGIE_URL;
  openServer({ service: "web", url: url() } as never);
  for (const n of names) sender()!.send({ n, long });
  for (let i = 0; i < names.length; i++) await sender()!.flush();
  allFit();
  expect(heard).toEqual(names);
});

test("spans", async () => {
  const vigie = vigieSpans({ url: url() });
  for (const name of names) vigie.onEnd({ name, kind: 0, spanContext: () => ({ traceId: "a".repeat(32), spanId: "b".repeat(16), traceFlags: 1 }), startTime: [1, 0], endTime: [1, 0], status: { code: 0 }, attributes: { long }, events: [], links: [], resource: { attributes: {} } } as never);
  await vigie.forceFlush();
  await vigie.shutdown();
  allFit();
  expect(heard).toEqual(names);
});

test("counts, with as many sets of words as one metric may have", async () => {
  const sends = start({ service: "shop", url: url(), environment: "production" });
  const shop = defines.events("in-parts", Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`wait${i}`, histogram({ took: ms(), who: text() })])));
  for (const wait of Object.values(shop)) for (let i = 0; i < 2_000; i++) (wait as { record: (fields: object) => void }).record({ took: i, who: `who-${i}` });
  await sends.flush();
  sends.stop();
  const counts = sizes.filter(({ path }) => path === "/v1/metrics");
  expect(counts.reduce((sum, { size }) => sum + size, 0)).toBeGreaterThan(MOST);
  expect(Math.max(...counts.map(({ size }) => size))).toBeLessThanOrEqual(MOST);
}, 20_000);

test("an exporter of OpenTelemetry answers once for all its parts, with the one that failed", () => {
  const got: number[] = [];
  const exporter = exportInParts({ export: (all: object[], done: (result: { code: number }) => void) => done({ code: got.push(all.length) === 2 ? 1 : 0 }) });
  const said: { code: number }[] = [];
  exporter.export(names.map(() => ({ attributes: { long } })), (result) => said.push(result));
  expect([got.reduce((a, b) => a + b), said]).toEqual([12, [{ code: 1 }]]);
  got.length = 0;
  exporter.export([], (result) => said.push(result));
  expect([got, said.length]).toEqual([[0], 2]);
});

test("a batch that failed halfway and comes again does not leave twice", async () => {
  const events = names.map((name) => ({ event: { name, long } }));
  const got: string[] = [];
  let isAway = false;
  const send = async (part: typeof events) => {
    if (got.length && !isAway) { isAway = true; throw new Error("away"); }
    got.push(...part.map(({ event }) => event.name));
  };
  await expect(sendInParts(events, send)).rejects.toThrow("away");
  // Its sender gives the same events in another list.
  await sendInParts([...events], send);
  expect(got).toEqual(names);
});

test("what holds itself, or is too large by itself, stops nothing", () => {
  const loop: Record<string, unknown> = {};
  loop.loop = loop;
  const huge = "x".repeat(6_000_000);
  expect(inParts<unknown>([loop, huge, 1, null]).map(({ length }) => length)).toEqual([1, 1, 2]);
});
