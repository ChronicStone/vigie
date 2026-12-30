/** The same spans to Vigie, from an OpenTelemetry of any age, and nothing else changes for whoever has them already. */
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { context, SpanKind, SpanStatusCode, trace } from "@opentelemetry/api";
import { InMemorySpanExporter, SimpleSpanProcessor, TracerProvider } from "@opentelemetry/sdk-trace";
import { alsoToVigie, vigieSpans } from "../../sdk/spans.ts";

let got: any[];
let answers: number[];
let most = Infinity;
let slow = 0;
let server: Bun.Server<undefined>;
beforeEach(() => {
  [got, answers, most] = [[], [], Infinity];
  server = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(request) {
    const body = (await request.json()) as any;
    const many = body.resourceSpans.flatMap(({ scopeSpans }: any) => scopeSpans.flatMap(({ spans }: any) => spans)).length;
    await Bun.sleep(slow);
    const status = answers.shift() ?? (many > most ? 413 : 200);
    if (status === 200) got.push({ path: new URL(request.url).pathname, key: request.headers.get("authorization"), ...body });
    return Response.json({}, { status });
  } });
});
afterEach(() => server.stop(true));
const to = () => ({ url: `http://127.0.0.1:${server.port}/`, key: "vk_1" });
const names = () => got.flatMap(({ resourceSpans }) => resourceSpans.flatMap(({ scopeSpans }: any) => scopeSpans.flatMap(({ spans }: any) => spans.map(({ name }: any) => name))));

test("a span arrives whole: what it is in, when, what it says and what broke", async () => {
  const vigie = vigieSpans(to());
  const tracer = new TracerProvider({ spanProcessors: [vigie as never] }).getTracer("shop", "1.2");
  const request = tracer.startSpan("GET /orders/:id", { kind: SpanKind.SERVER, startTime: [1_800_000_000, 5], attributes: { "http.response.status_code": 500, slow: true, share: 0.5, tags: ["a", "b"] } });
  const query = tracer.startSpan("select", {}, trace.setSpan(context.active(), request));
  query.end();
  request.recordException(new Error("No card"));
  request.setStatus({ code: SpanStatusCode.ERROR, message: "No card" });
  request.end([1_800_000_001, 0]);
  await vigie.forceFlush();
  expect(got).toHaveLength(1);
  expect(got[0]).toMatchObject({ path: "/otlp/v1/traces", key: "Bearer vk_1" });
  const [{ scope, spans: [child, parent] }] = got[0].resourceSpans[0].scopeSpans;
  expect(scope).toEqual({ name: "shop", version: "1.2" });
  expect(child.parentSpanId).toBe(parent.spanId);
  expect(parent).toMatchObject({ kind: 2, startTimeUnixNano: "1800000000000000005", endTimeUnixNano: "1800000001000000000", status: { code: 2, message: "No card" }, events: [{ name: "exception" }] });
  expect(parent.attributes).toEqual([{ key: "http.response.status_code", value: { intValue: "500" } }, { key: "slow", value: { boolValue: true } }, { key: "share", value: { doubleValue: 0.5 } }, { key: "tags", value: { arrayValue: { values: [{ stringValue: "a" }, { stringValue: "b" }] } } }]);
});

test("an exporter that is there gets what it got, and gives the answer", async () => {
  const theirs = new InMemorySpanExporter();
  const exporter = alsoToVigie(theirs, to());
  expect(exporter).toBe(theirs);
  const provider = new TracerProvider({ spanProcessors: [new SimpleSpanProcessor({ exporter })] });
  provider.getTracer("shop").startSpan("price").end();
  await provider.forceFlush();
  expect(theirs.getFinishedSpans().map(({ name }) => name)).toEqual(["price"]);
  await exporter.shutdown();
  expect(names()).toEqual(["price"]);
});

test("a Vigie that is away gets it later, and one that refuses the key is not asked again", async () => {
  const vigie = vigieSpans(to());
  const tracer = new TracerProvider({ spanProcessors: [vigie as never] }).getTracer("shop");
  answers = [503];
  tracer.startSpan("first").end();
  await vigie.forceFlush();
  expect(names()).toEqual([]);
  await vigie.forceFlush();
  expect(names()).toEqual(["first"]);
  answers = [401];
  tracer.startSpan("second").end();
  await vigie.forceFlush();
  tracer.startSpan("third").end();
  await vigie.forceFlush();
  expect(names()).toEqual(["first"]);
});

test("while Vigie is away what waits has a weight it cannot pass, and one long span takes no other along when it is there", async () => {
  const vigie = vigieSpans(to());
  const tracer = new TracerProvider({ spanProcessors: [vigie as never] }).getTracer("shop");
  const say = (count: number, query: string) => Array.from({ length: count }, (_, at) => tracer.startSpan(`${at}`, { attributes: { "db.system.name": "postgresql", "db.query.text": query }, kind: SpanKind.CLIENT }).end());
  say(1, "x".repeat(1_000_000));
  await vigie.forceFlush();
  say(400, "select 1");
  await vigie.forceFlush();
  expect(names()).toHaveLength(401);
  got = [];
  answers = Array.from({ length: 20 }, () => 503);
  using told = spyOn(console, "warn").mockImplementation(() => {});
  say(500, "x".repeat(20_000));
  await vigie.forceFlush();
  say(500, "x".repeat(20_000));
  answers = [];
  await vigie.forceFlush();
  expect(names().length).toBeGreaterThan(150);
  expect(names().length).toBeLessThan(260);
  expect(told.mock.calls.flat().join()).toContain(`${1_000 - names().length} steps of requests were lost`);
  // The first that waited, and once Vigie is back there is room for all.
  expect(names()[0]).toBe("0");
  got = [];
  say(500, "select 1");
  await vigie.forceFlush();
  expect(names()).toHaveLength(500);
});

test("without an address nothing is sent, as in tests", async () => {
  delete process.env.VIGIE_URL;
  const vigie = vigieSpans();
  new TracerProvider({ spanProcessors: [vigie as never] }).getTracer("shop").startSpan("price").end();
  await vigie.forceFlush();
  expect(got).toEqual([]);
});

test("a span that cannot be written is left out alone, whatever is wrong with it, and nothing is thrown into the app", async () => {
  const thrown: unknown[] = [];
  const hear = (error: unknown) => void thrown.push(error);
  process.on("unhandledRejection", hear);
  const vigie = vigieSpans(to());
  const tracer = new TracerProvider({ spanProcessors: [vigie as never] }).getTracer("shop");
  const good = (name: string) => tracer.startSpan(name).end();
  good("before");
  tracer.startSpan("no date", { startTime: new Date("not a date") }).end();
  tracer.startSpan("a fraction", { startTime: [1_798_317_687.979, 0] }).end();
  tracer.startSpan("before 1970", { startTime: [-5, 0] }).end();
  tracer.startSpan("no number", { attributes: { share: Number.NaN, all: Number.POSITIVE_INFINITY, large: 1e300 } }).end();
  const bare = { spanContext: () => ({ traceId: "a".repeat(32), spanId: "b".repeat(16), traceFlags: 1 }) };
  const span = { ...bare, name: "x", kind: 0, startTime: [1, 0], endTime: [1, 0], status: { code: 0 }, attributes: {}, events: [], links: [], resource: { attributes: {} } };
  // From another library, of another version, or with a value that has no text.
  for (const odd of [undefined, {}, bare, { ...span, resource: undefined }, { ...span, attributes: { it: Object.create(null) } }, { ...span, events: null }, { ...bare, spanContext() { throw new Error("No context"); } }]) expect(() => vigie.onEnd(odd as never)).not.toThrow();
  good("after");
  await vigie.forceFlush();
  expect(names()).toEqual(["before", "no number", "after"]);
  // All of them at once, and the next ones still leave.
  tracer.startSpan("no date", { startTime: new Date(Number.NaN) }).end();
  await vigie.forceFlush();
  good("later");
  await vigie.forceFlush();
  await Bun.sleep(20);
  process.off("unhandledRejection", hear);
  expect([names().at(-1), thrown]).toEqual(["later", []]);
});

test("only 401 and 403 are about the key: a 404 passes, and what is too large leaves in smaller parts", async () => {
  const vigie = vigieSpans(to());
  const tracer = new TracerProvider({ spanProcessors: [vigie as never] }).getTracer("shop");
  const say = (...all: string[]) => all.forEach((name) => tracer.startSpan(name).end());
  for (const status of [404, 408, 429, 502]) {
    answers = [status];
    say(`at ${status}`);
    await vigie.forceFlush();
    expect(names()).not.toContain(`at ${status}`);
    await vigie.forceFlush();
    expect(names()).toContain(`at ${status}`);
  }
  got = [];
  most = 2;
  say("a", "b", "c", "d", "e");
  await vigie.forceFlush();
  expect(names()).toEqual(["a", "b", "c", "d", "e"]);
  // One that is too large by itself, and one that Vigie cannot read, take no other along.
  got = [];
  answers = [413];
  say("huge");
  await vigie.forceFlush();
  answers = [400];
  say("odd");
  await vigie.forceFlush();
  say("fine");
  await vigie.forceFlush();
  expect(names()).toEqual(["fine"]);
});

test("an exporter that is not there, or that nobody may change, stays as it is", () => {
  const frozen = Object.freeze(new InMemorySpanExporter());
  expect([alsoToVigie(undefined, to()), alsoToVigie(frozen, to())]).toEqual([undefined, frozen]);
});

test("it asks for no part of Node by name: Next.js loads the same file at the edge", async () => {
  const { metafile } = await Bun.build({ entrypoints: [`${import.meta.dir}/../../sdk/spans.ts`], target: "browser", metafile: true });
  const inputs = (metafile as unknown as { inputs: Record<string, { imports: { path: string }[] }> }).inputs;
  expect(Object.values(inputs).flatMap(({ imports }) => imports.map(({ path }) => path)).filter((path) => /^node:|^bun:/.test(path))).toEqual([]);
  expect(Object.keys(inputs).length).toBeGreaterThan(4);
});

test("where `process` has nothing but its variables, and the rest of it throws, the spans leave all the same", async () => {
  const real = globalThis.process;
  const edge = new Proxy({ env: { VIGIE_URL: to().url, VIGIE_KEY: "vk_1" } } as object, { get: (has, name) => (name in has ? (has as Record<PropertyKey, unknown>)[name] : () => { throw new Error(`A Node.js API is used (process.${String(name)})`); }) });
  let vigie: ReturnType<typeof vigieSpans>;
  globalThis.process = edge as never;
  try {
    vigie = vigieSpans();
    const span = new TracerProvider({ spanProcessors: [vigie as never] }).getTracer("shop").startSpan("GET /api/e");
    span.recordException(new Error("No card"));
    span.end();
    await vigie.forceFlush();
  } finally {
    globalThis.process = real;
  }
  expect(names()).toEqual(["GET /api/e"]);
});

test("what waits is written early, and each still arrives whole, once, with what was said of it until it left", async () => {
  const vigie = vigieSpans(to(), { scheduledDelayMillis: 60_000 });
  const tracer = new TracerProvider({ spanProcessors: [vigie as never] }).getTracer("shop");
  const [broken, request, job] = [tracer.startSpan("broken").setStatus({ code: SpanStatusCode.ERROR }), tracer.startSpan("request", { kind: SpanKind.SERVER }), tracer.startSpan("job", { kind: SpanKind.CONSUMER })];
  for (const one of [broken, request, job]) one.end();
  for (let at = 0; at < 100; at++) tracer.startSpan(`${at}`, { attributes: { at } }).end();
  // What the logger of the app says of a request that it has answered already.
  for (const one of [broken, request, job]) (one as unknown as { name: string }).name += ", said later";
  await vigie.forceFlush();
  expect(got).toHaveLength(1);
  expect(got[0].resourceSpans).toHaveLength(1);
  expect(names().sort()).toEqual(["broken, said later", "request, said later", "job, said later", ...Array.from({ length: 100 }, (_, at) => `${at}`)].sort());
});

test("what an app learns of itself a moment later is asked for once, and is on all that leaves", async () => {
  let asked = 0;
  const attributes: Record<string, string> = { "service.name": "shop" };
  const resource = {
    attributes,
    asyncAttributesPending: true,
    async waitForAsyncAttributes() {
      asked++;
      await Bun.sleep(5);
      attributes["host.id"] = "m_1";
      this.asyncAttributesPending = false;
    },
  };
  const vigie = vigieSpans(to(), { scheduledDelayMillis: 60_000 });
  const end = (name: string) => vigie.onEnd({ name, kind: 0, startTime: [1, 0], endTime: [1, 0], status: { code: 0 }, attributes: {}, events: [], links: [], resource, spanContext: () => ({ traceId: "a".repeat(32), spanId: "b".repeat(16), traceFlags: 1 }) } as never);
  for (let at = 0; at < 40; at++) end(`${at}`);
  await Bun.sleep(20);
  for (let at = 40; at < 80; at++) end(`${at}`);
  await vigie.forceFlush();
  expect([asked, names().length]).toEqual([1, 80]);
  expect(got[0].resourceSpans.map(({ resource: { attributes: all } }: any) => all.map(({ key }: any) => key))).toEqual([["service.name", "host.id"]]);
});

test("a call to a provider is named once its answer is read, however many have ended since", async () => {
  const vigie = vigieSpans(to(), { scheduledDelayMillis: 60_000 });
  const tracer = new TracerProvider({ spanProcessors: [vigie as never] }).getTracer("shop");
  const call = tracer.startSpan("GET", { kind: SpanKind.CLIENT });
  const search = tracer.startSpan("search", { kind: SpanKind.CLIENT, attributes: { "db.system": "elasticsearch", "http.request.method": "POST" } });
  for (const one of [call, search]) one.end();
  for (let at = 0; at < 300; at++) tracer.startSpan(`${at}`, { kind: SpanKind.CLIENT, attributes: { "db.system.name": "postgresql" } }).end();
  Object.assign(call, { name: "carrier.track", attributes: { "vigie.outcome": "refused" } });
  Object.assign(search, { name: "search.find" });
  await vigie.forceFlush();
  expect(names()).toHaveLength(302);
  expect(names()).toEqual(expect.arrayContaining(["carrier.track", "search.find"]));
});

test("one long span that waits while Vigie is away leaves room for all the others", async () => {
  const vigie = vigieSpans(to());
  const tracer = new TracerProvider({ spanProcessors: [vigie as never] }).getTracer("shop");
  const say = (count: number, query: string) => Array.from({ length: count }, (_, at) => tracer.startSpan(`${at}`, { attributes: { "db.system.name": "postgresql", "db.query.text": query }, kind: SpanKind.CLIENT }).end());
  answers = [503, 503, 503];
  // Longer than all that may wait: it is left out, alone.
  say(1, "x".repeat(4_100_000));
  say(1, "x".repeat(1_000_000));
  say(2, "select 1");
  await vigie.forceFlush();
  // And one more while it is away already.
  say(1, "x".repeat(4_100_000));
  say(500, "select 1");
  await vigie.forceFlush();
  answers = [];
  await vigie.forceFlush();
  expect(names()).toHaveLength(503);
});

test("one that is not whole takes none of those that wait beside it along", async () => {
  const vigie = vigieSpans(to(), { scheduledDelayMillis: 60_000 });
  const tracer = new TracerProvider({ spanProcessors: [vigie as never] }).getTracer("shop");
  const bare = { spanContext: () => ({ traceId: "a".repeat(32), spanId: "b".repeat(16), traceFlags: 1 }) };
  for (const odd of [bare, { ...bare, attributes: null, status: null, events: null }, { ...bare, resource: { asyncAttributesPending: true, waitForAsyncAttributes() {} } }]) vigie.onEnd(odd as never);
  for (let at = 0; at < 100; at++) tracer.startSpan(`${at}`).end();
  await vigie.forceFlush();
  expect(names()).toHaveLength(100);
});

test("what ends while all that waited leaves, once Vigie is back, is not lost", async () => {
  const vigie = vigieSpans(to(), { scheduledDelayMillis: 60_000 });
  const tracer = new TracerProvider({ spanProcessors: [vigie as never] }).getTracer("shop");
  const say = (count: number, name: string) => Array.from({ length: count }, () => tracer.startSpan(name, { kind: SpanKind.CLIENT, attributes: { "db.system.name": "postgresql", "db.query.text": "x".repeat(1_000) } }).end());
  answers = [503, 503, 503];
  say(6_000, "waited");
  await vigie.forceFlush();
  answers = [];
  slow = 20;
  const all = vigie.forceFlush();
  for (let at = 0; at < 5; at++) {
    await Bun.sleep(15);
    say(100, "new");
  }
  await all;
  slow = 0;
  await vigie.forceFlush();
  expect(names().filter((name) => name === "new")).toHaveLength(500);
});
