import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { context, propagation, SpanKind, SpanStatusCode, trace } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { W3CTraceContextPropagator } from "@opentelemetry/core";
import { type ReadableSpan, TracerProvider } from "@opentelemetry/sdk-trace";
import { secretAddresses, withoutSecrets } from "../../sdk/addresses.ts";
import { begin, following } from "../../sdk/following.ts";
import { isIgnoredCommand, isOwn, place, settle, type VigieOptions } from "../../sdk/options.ts";
import { weFollow } from "../../sdk/place.ts";
import { hear, type Seen } from "../../sdk/recorder.ts";
import { call, run } from "../../sdk/run.ts";

const spans: ReadableSpan[] = [];
for (const each of [context, trace, propagation]) each.disable();
context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
propagation.setGlobalPropagator(new W3CTraceContextPropagator());
trace.setGlobalTracerProvider(new TracerProvider({ spanProcessors: [following(), { onStart() {}, onEnd: (span) => void spans.push(span), forceFlush: async () => {}, shutdown: async () => {} }] }));
weFollow(true);
const heard: Seen[] = [];
const stop = hear((seen) => heard.push(seen));
afterAll(() => {
  stop();
  weFollow(false);
  secretAddresses({});
  for (const each of [context, trace, propagation]) each.disable();
});
const options = (given: Partial<VigieOptions>) => {
  place().settled = settle({});
  begin(given);
};
beforeEach(() => {
  spans.length = heard.length = 0;
  options({ providers: { "api.parcelo.example": { name: "Parcelo", operations: { "POST /labels": "labels.create", "GET /labels/:id": "labels.read", "/token": "token" } }, "*.paynest.example": "Paynest" }, own: ["api.shop.example"] });
});

/** What the instrumentation of `fetch` does. */
async function asked(method: string, address: string, status = 200) {
  const { hostname, pathname, search } = new URL(address);
  const span = trace.getTracer("fetch").startSpan(method, { kind: SpanKind.CLIENT, attributes: { "http.request.method": method, "url.full": address, "url.path": pathname, "url.query": search, "server.address": hostname } });
  const sent: Record<string, string> = {};
  propagation.inject(trace.setSpan(context.active(), span), sent);
  await Promise.resolve();
  span.setAttribute("http.response.status_code", status);
  span.end();
  return sent;
}
const stepOf = (at = 0): Record<string, unknown> => ({ name: spans[at]!.name, ...spans[at]!.attributes });
const events = () => heard.flatMap((one) => ("run" in one ? [one.run.event] : []));

describe("a client that is followed already", () => {
  test("has the names that the app gives, before anything leaves, and counts on the event of its work", async () => {
    await run("parcels.ship", async () => {
      await asked("POST", "https://api.parcelo.example/token");
      await asked("POST", "https://api.parcelo.example/labels?mail=ann@shop.example", 503);
      await asked("GET", "https://api.parcelo.example/labels/8812/");
      await asked("GET", "https://eu.paynest.example/v2/ann");
    });
    const [token, label, read, pay] = spans.map((_, at) => stepOf(at));
    expect(token).toMatchObject({ name: "Parcelo token", "provider.operation": "token" });
    expect(label).toEqual({ name: "Parcelo labels.create", "http.request.method": "POST", "server.address": "api.parcelo.example", "peer.service": "Parcelo", "provider.operation": "labels.create", "url.template": "/labels", "http.response.status_code": 503 });
    expect(read).toMatchObject({ "provider.operation": "labels.read", "url.template": "/labels/:id" });
    // It has a name, and nobody said what this address does.
    expect(pay).toEqual({ name: "GET", "http.request.method": "GET", "server.address": "eu.paynest.example", "peer.service": "Paynest", "http.response.status_code": 200 });
    expect(JSON.stringify(spans.map(({ attributes }) => attributes))).not.toMatch(/ann|8812/);
    expect(events()).toMatchObject([{ Parcelo: { remote: { requestCount: 3, lastOperation: "labels.read", lastStatus: 200 } }, Paynest: { remote: { requestCount: 1, lastOperation: "GET" } } }]);
    expect(heard.flatMap((one) => ("call" in one ? [[one.call.provider, one.call.operation, one.call.outcome]] : []))).toEqual([["Parcelo", "token", "ok"], ["Parcelo", "labels.create", "failed"], ["Parcelo", "labels.read", "ok"], ["Paynest", "GET", "ok"]]);
  });

  test("an answer that the app waits for keeps its status, and is no failure", async () => {
    options({ providers: { "mail.example": { name: "Mail", operations: { "GET /insights/:id": { name: "insights.get", expected: [404] }, "POST /mails": "mails.send" } } } });
    /** As the instrumentation of `fetch` does on a 4xx. */
    const refused = (method: string, path: string, status: number) => {
      const span = trace.getTracer("fetch").startSpan(method, { kind: SpanKind.CLIENT, attributes: { "http.request.method": method, "url.path": path, "server.address": "mail.example" } });
      span.setAttributes({ "http.response.status_code": status, "error.type": String(status) });
      span.setStatus({ code: SpanStatusCode.ERROR });
      span.end();
    };
    run("mails.read", () => {
      refused("GET", "/insights/12", 404);
      refused("GET", "/insights/12", 500);
      refused("POST", "/mails", 404);
    });
    expect(spans.slice(0, 3).map(({ name, status, attributes }) => [name, status.code, attributes["http.response.status_code"], attributes["provider.answer"], attributes["error.type"]])).toEqual([
      ["Mail insights.get", SpanStatusCode.UNSET, 404, "ok", undefined],
      ["Mail insights.get", SpanStatusCode.ERROR, 500, undefined, "500"],
      ["Mail mails.send", SpanStatusCode.ERROR, 404, undefined, "404"],
    ]);
    expect(heard.flatMap((one) => ("call" in one ? [[one.call.status, one.call.outcome, one.call.reason]] : []))).toEqual([[404, "ok", undefined], [500, "failed", "500"], [404, "failed", "404"]]);
  });

  test("and is counted once where the app says the call itself too", async () => {
    await run("parcels.ship", async () => {
      await call("Parcelo", { operation: "labels.make", host: "api.parcelo.example" }, () => asked("POST", "https://api.parcelo.example/labels"));
      const from = Date.now();
      await asked("POST", "https://api.parcelo.example/labels");
      call("Parcelo", { operation: "labels.again", host: "api.parcelo.example", status: 200, durationMs: Date.now() - from });
    });
    expect(spans.map(({ name }) => name)).toEqual(["Parcelo labels.make", "Parcelo labels.again", "task parcels.ship"]);
    expect(events()).toMatchObject([{ Parcelo: { remote: { requestCount: 2 } } }]);
  });
});

test("the trace goes on in one's own services, and nobody else hears of it", async () => {
  const [ours, inside, theirs] = [await asked("GET", "https://api.shop.example/orders/12?page=2"), await asked("GET", "http://billing/invoices"), await asked("GET", "https://api.elsewhere.example/people/ann")];
  expect([ours, inside, theirs].map(({ traceparent }) => Boolean(traceparent))).toEqual([true, true, false]);
  expect(stepOf(0)["url.full"]).toBe("https://api.shop.example/orders/12?page=2");
  expect(stepOf(2)).toEqual({ name: "GET", "http.request.method": "GET", "server.address": "api.elsewhere.example", "http.response.status_code": 200 });
});

test("what only one's own network knows is one's own", () => {
  for (const host of ["localhost", "billing", "10.0.3.7", "172.20.0.4", "192.168.1.9", "::1", "billing.internal", "shop.default.svc.cluster.local", "API.shop.example"]) expect(isOwn(host), host).toBe(true);
  for (const host of ["example.com", "172.40.0.4", "8.8.8.8", "shop.example", "localhost.example", ""]) expect(isOwn(host), host).toBe(false);
});

test("the names of 2.3 say the same as those of 2.4, and both together say both", () => {
  expect(settle({ secrets: { paths: ["webhooks"], query: ["code"] }, secretPaths: ["reset"], secretQuery: ["pin"], ignore: { paths: ["/health"] }, ignorePaths: ["/ready"] })).toMatchObject({ secrets: { paths: ["webhooks", "reset"], names: ["code", "pin"] }, ignore: { paths: ["/health", "/ready"], commands: [], mail: false } });
  options({ ignore: { commands: ["queue:*", "migration:run"] } });
  expect(["queue:work", "migration:run", "migration:fresh"].map(isIgnoredCommand)).toEqual([true, true, false]);
});

test("an address keeps its query, without its secrets and without anybody's e-mail", () => {
  options({ secrets: { query: ["code"], paths: ["webhooks"] } });
  expect(withoutSecrets("https://shop.example/orders?page=2&sort=-total&to=ann@shop.example&cc=bob%2Bx%40shop.example&code=8812&token=abc")).toBe("https://shop.example/orders?page=2&sort=-total&to=[REDACTED]&cc=[REDACTED]&code=[REDACTED]&token=[REDACTED]");
  expect(withoutSecrets("/webhooks/abc?q=5%25%20off&at=@home")).toBe("/webhooks/[REDACTED]?q=5%25%20off&at=[REDACTED]");
  expect(withoutSecrets("Mail ann about a=b")).toBe("Mail ann about a=b");
});

test("what could not be followed is said, once, with what to do", () => {
  const lines: string[] = [];
  const { warn } = console;
  console.warn = (line: string) => void lines.push(line);
  try {
    options({ follow: { pg: {}, redis: { set() {} } } });
    options({ follow: { mongo: {} } as never });
    place().patch = () => ["http"];
    options({ follow: { http: {}, https: {} } });
  } finally {
    console.warn = warn;
    delete place().patch;
  }
  expect(lines).toEqual([
    expect.stringContaining("follow: redis is not followed. It takes `Redis` of ioredis"),
    expect.stringContaining("follow: pg is not followed. Vigie has to start OpenTelemetry first"),
    expect.stringContaining("follow: mongo is not followed. Vigie follows redis, pg, http, https, pino, winston, bunyan, evlog."),
    expect.stringContaining("follow: https is not followed. This version"),
  ]);
});
