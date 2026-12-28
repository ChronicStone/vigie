/** A page of SvelteKit whose requests something else follows, as `@vigiejs/sdk/register` does: one request, with its route and its loaders. */
import { afterAll, expect, spyOn, test } from "bun:test";
import { channel } from "node:diagnostics_channel";
import { EventEmitter } from "node:events";

const all = globalThis as Record<symbol, unknown>;
const [API, OPEN, OURS] = ["opentelemetry.js.api.1", "vigie.server", "vigie.follows"].map((name) => Symbol.for(name)) as [symbol, symbol, symbol];
afterAll(() => [API, OPEN, OURS].forEach((each) => delete all[each]));

test("a page says its route and its loaders on the request that is followed, and an API what was thrown", async () => {
  const sent: Record<string, unknown>[] = [];
  let span: Record<string, unknown> | undefined;
  const told: unknown[] = [];
  let timing = "";
  all[OPEN] = { url: "", send: (fields: Record<string, unknown>) => sent.push(fields), flush: async () => {} };
  all[OURS] = true;
  all[API] = { version: "1.99.0", propagation: {}, context: { active: () => ({ getValue: () => span }) }, trace: { getTracer: () => ({ startActiveSpan: (name: string, _options: object, run: (span: object) => unknown) => (told.push(name), run({})) }) } };
  const quiet = spyOn(console, "error").mockImplementation(() => {});
  const { trace } = await import("../src/server/svelte.ts");
  const tracer = trace.getTracer("sveltekit");

  const ask = async (url: string, type: string, status: number, answer: () => Promise<unknown>) => {
    told.length = sent.length = 0;
    const attributes: Record<string, unknown> = {};
    span = { kind: 1, attributes, spanContext: () => ({ traceId: "t1", spanId: "s1" }), updateName: () => {}, setAttribute: (name: string, value: unknown) => void (attributes[name] = value), recordException: ({ message }: Error) => told.push(message) };
    const response = Object.assign(new EventEmitter(), { statusCode: status, writableFinished: true, writeHead: () => {}, getHeader: () => undefined, appendHeader: (_: string, value: string) => void (timing = value) });
    channel("http.server.request.start").publish({ request: { method: "GET", url, headers: {} }, response });
    await answer();
    (response.writeHead as (...said: unknown[]) => void)(status, { "content-type": type });
    channel("http.server.response.finish").publish({ response });
    return attributes["http.route"];
  };
  const root = (route: string, run: () => unknown) => tracer.startActiveSpan("sveltekit.handle.root", { attributes: { "http.route": route } }, async () => run()) as Promise<unknown>;

  expect(await ask("/orders/7781", "text/html", 200, () => root("/orders/[id]", () => tracer.startActiveSpan("sveltekit.load", { attributes: { "sveltekit.load.node_id": "src/routes/orders/[id]/+page.server.ts" } }, async () => ({}))))).toBe("/orders/[id]");
  expect(told).toEqual(["sveltekit.handle.root", "sveltekit.load"]);
  expect(sent.find(({ operation }) => operation)).toMatchObject({ operation: "page.rendered", trace_id: "t1", "route.pattern": "/orders/[id]", "ssr.loaders": 1, "ssr.slowestLoader": "/orders/[id]" });
  expect(timing).toContain("00-t1-");
  // It was made for this one: only what nobody made is from a cache.
  expect(sent.some((each) => "ssr.cache" in each)).toBe(false);

  expect(await ask("/api/pay", "application/json", 500, () => root("/api/pay", () => console.error(new Error("No basket"))))).toBe("/api/pay");
  expect([told, sent]).toEqual([["sveltekit.handle.root", "No basket"], []]);
  quiet.mockRestore();
});
