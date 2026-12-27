/**
 * Connects an app on Node.js or Bun that has no package of its own here, without a change in its code:
 *
 *     node --import @vigiejs/sdk/register server.js
 *
 * OpenTelemetry follows its requests, its queries and its calls, and what `@vigiejs/sdk` says leaves too, in the same traces.
 * Where to send comes from `VIGIE_URL` and `VIGIE_KEY`, also from a `.env`. Without an address, nothing starts.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { BESIDE, followImports, type Instrumentation, lettingThrough, stopFollowing } from "./beside.ts";
import { eachSays, saidIn } from "./contexts.ts";
import { readEnv } from "./env.ts";
import { deepStacks, stacksInOwnFiles } from "./files.ts";
import { elysia } from "./elysia.ts";
import { hono } from "./hono.ts";
import { exportInParts } from "./in-parts.ts";
import { type Base, onBun, onNode } from "./modules.ts";
import { giveWay, isFollowed, isOurs } from "./place.ts";
import { briefly } from "./quietly.ts";
import { batchOptions, followErrors } from "./refusals.ts";
import { followLines } from "./refused-lines.ts";
import { type Around } from "./requests.ts";
import { refused, say, surround } from "./runtime.ts";
import { type Api, followBun, followFastify } from "./servers.ts";
import { start } from "./start.ts";

const FOLLOWS = "@opentelemetry/auto-instrumentations-node";
const env = process.env;
const beside = (file: string) => join(process.cwd(), file);

readEnv();

function about(): { name?: string; version?: string } {
  try {
    return JSON.parse(readFileSync(beside("package.json"), "utf8")) as { name?: string; version?: string };
  } catch {
    return {};
  }
}

const url = env.VIGIE_URL?.replace(/\/$/, "");
if (url && !URL.canParse(url)) say(`VIGIE_URL is not an address (${url}), so nothing is sent.`);
else if (url) {
  deepStacks();
  const { name, version } = about();
  // The first of each is what `@vigiejs/web` reads: a full-stack app has both, and is one service.
  const service = env.VIGIE_SERVICE ?? env.OTEL_SERVICE_NAME ?? env.APP_NAME ?? name?.replace(/^@[^/]+\//, "") ?? "app";
  const environment = env.VIGIE_ENVIRONMENT ?? env.APP_ENV ?? env.NODE_ENV ?? "development";
  const release = env.VIGIE_RELEASE ?? env.APP_VERSION ?? version;
  const telemetry = start({ service, url, key: env.VIGIE_KEY || undefined, release, environment });
  const traces = env.VIGIE_TRACES_OFF ? undefined : follow(url, { "service.name": service, "deployment.environment.name": environment, ...(release && { "service.version": release }) });

  const leave = () => briefly(Promise.all([telemetry.flush(), traces?.shutdown()]));
  // Listening cancels Node's own exit, so the signal is sent again, unless the app listens too and closes by itself.
  process.once("SIGTERM", () => {
    const closesItself = process.listenerCount("SIGTERM") > 0;
    void leave().then(() => void (closesItself || process.kill(process.pid, "SIGTERM")));
  });
  process.once("beforeExit", () => void leave());
}

type Span = { events: { attributes?: Record<string, unknown> }[] };
type Exporter = { export(spans: Span[], done: (result: { error?: { code?: number } }) => void): void };
type Provider = { shutdown(): Promise<void> };
type Sdk = Provider & { start(): void };
type Global = { trace: { getTracerProvider(): { getDelegate?(): Provider } }; metrics: { getMeterProvider(): object }; logs?: { getLoggerProvider(): object } };
type Loaded = {
  api: Api & Global;
  instrumentation: { InstrumentationBase: Base };
  node: { NodeSDK: new (options: object) => Sdk };
  auto: { getNodeAutoInstrumentations(options: object): Instrumentation[] };
  resources: { resourceFromAttributes(attributes: object): unknown };
  metrics: { PeriodicExportingMetricReader: new (options: object) => unknown; MeterProvider: new (options: object) => Provider };
  spans: { BatchSpanProcessor: new (options: object) => unknown };
  logs: { BatchLogRecordProcessor: new (options: object) => unknown; LoggerProvider: new (options: object) => Provider };
  toLogs: { OTLPLogExporter: new (options: object) => Exporter };
  toMetrics: { OTLPMetricExporter: new (options: object) => unknown };
  toTraces: { OTLPTraceExporter: new (options: object) => Exporter };
};

/** The app installs one package of OpenTelemetry. The others are those that this one brought. */
function openTelemetry(): Loaded & { hook: string } | undefined {
  let auto: string;
  try {
    auto = createRequire(beside("package.json")).resolve(FOLLOWS);
  } catch {
    if (isFollowed()) say(BESIDE);
    else say(`${FOLLOWS} is not installed, so only what the app says itself is sent, and no request. Install it beside @vigiejs/sdk.`);
    return undefined;
  }
  const own = createRequire(auto);
  const sdk = createRequire(own.resolve("@opentelemetry/sdk-node"));
  return {
    auto: own(auto),
    api: own("@opentelemetry/api"),
    instrumentation: own("@opentelemetry/instrumentation"),
    node: own("@opentelemetry/sdk-node"),
    resources: sdk("@opentelemetry/resources"),
    metrics: sdk("@opentelemetry/sdk-metrics"),
    spans: sdk("@opentelemetry/sdk-trace"),
    logs: sdk("@opentelemetry/sdk-logs"),
    toLogs: sdk("@opentelemetry/exporter-logs-otlp-proto"),
    toMetrics: sdk("@opentelemetry/exporter-metrics-otlp-proto"),
    toTraces: sdk("@opentelemetry/exporter-trace-otlp-proto"),
    hook: own.resolve("@opentelemetry/instrumentation"),
  };
}

/** Express, Fastify and Koa answer an error with one of these. */
function statusOf(error: unknown) {
  const { status, statusCode } = error as { status?: unknown; statusCode?: unknown };
  return status ?? statusCode;
}

/** What the global of OpenTelemetry gives once our SDK is in it. */
function given({ metrics, logs, trace }: Global) {
  return { metrics: metrics.getMeterProvider(), logs: logs?.getLoggerProvider(), traces: trace.getTracerProvider().getDelegate?.() };
}

function follow(url: string, resource: object): Provider | undefined {
  let loaded: ReturnType<typeof openTelemetry>;
  try {
    loaded = openTelemetry();
  } catch (error) {
    // An app may hold an older `@opentelemetry/api` than these packages take. Vigie is never why it does not start.
    say(`${FOLLOWS} does not load with the OpenTelemetry that this app has, so no request is sent: ${error instanceof Error ? error.message : String(error)}. npm ls @opentelemetry/api says which are there.`);
  }
  if (!loaded) return undefined;
  const { api, instrumentation, node, auto, resources, metrics, spans, logs, toLogs, toMetrics, toTraces, hook } = loaded;
  const headers = env.VIGIE_KEY ? { authorization: `Bearer ${env.VIGIE_KEY}` } : undefined;
  const traces = exportInParts(new toTraces.OTLPTraceExporter({ url: `${url}/otlp/v1/traces`, headers }));
  const send = traces.export.bind(traces);
  // An error in a trace says the files of the app too.
  traces.export = (spans, done) => {
    for (const { events } of spans) for (const { attributes } of events) stacksInOwnFiles(attributes);
    send(spans, (result) => {
      const status = result.error?.code;
      if (status === 401 || status === 403) refused(url, status);
      done(result);
    });
  };
  // Every second, as all that we send. By itself it waits for five, while someone looks at an empty page.
  env.OTEL_BSP_SCHEDULE_DELAY ??= "1000";
  env.OTEL_BLRP_SCHEDULE_DELAY ??= "1000";
  const { origin } = new URL(url);
  const about = resources.resourceFromAttributes(resource);
  const metricReaders = [new metrics.PeriodicExportingMetricReader({ exporter: new toMetrics.OTLPMetricExporter({ url: `${url}/otlp/v1/metrics`, headers }), exportIntervalMillis: 30_000 })];
  // What the app logs with pino or winston, or says with OpenTelemetry.
  const logRecordProcessors = [new logs.BatchLogRecordProcessor({ exporter: exportInParts(new toLogs.OTLPLogExporter({ url: `${url}/otlp/v1/logs`, headers })) })];
  const followed = isFollowed();
  // Beside another one, what follows requests is not even made: some of it looks at what is loaded already.
  const { OTEL_NODE_ENABLED_INSTRUMENTATIONS: chosen } = env;
  if (followed) env.OTEL_NODE_ENABLED_INSTRUMENTATIONS = "runtime-node,pino,winston,bunyan";
  const instrumentations = auto.getNodeAutoInstrumentations({
    // Every file read, every connection of a pool and every name looked up would be a span of its own.
    "@opentelemetry/instrumentation-fs": { enabled: false },
    "@opentelemetry/instrumentation-net": { enabled: false },
    "@opentelemetry/instrumentation-dns": { enabled: false },
    // What is sent to Vigie is no call of the app.
    "@opentelemetry/instrumentation-undici": { ignoreRequestHook: (request: { origin: string }) => request.origin === origin },
  });
  lettingThrough(instrumentations, () => !isOurs());
  surround(() => {
    const span = api.trace.getActiveSpan()?.spanContext();
    return span && { trace: span.traceId, span: span.spanId, context: saidIn(api.context.active() as Around) };
  });
  if (followed) {
    if (chosen === undefined) delete env.OTEL_NODE_ENABLED_INSTRUMENTATIONS;
    else env.OTEL_NODE_ENABLED_INSTRUMENTATIONS = chosen;
    say(BESIDE);
    const [meters, loggers] = [new metrics.MeterProvider({ resource: about, readers: metricReaders }), new logs.LoggerProvider({ resource: about, processors: logRecordProcessors })];
    stopFollowing(instrumentations, { metrics: meters, logs: loggers });
    followLines(statusOf, loggers as never);
    return { shutdown: () => Promise.all([meters.shutdown(), loggers.shutdown()]).then(() => {}) };
  }
  if (!process.versions.bun) {
    instrumentations.push(onNode(instrumentation.InstrumentationBase, hono, api), onNode(instrumentation.InstrumentationBase, elysia, api));
    followImports(instrumentations, hook);
  }
  // An answer from 400 to 499 is between the app and its caller, also where Express, Fastify or a library writes the error down.
  const errors = followErrors({ statusOf });
  const sdk = new node.NodeSDK({ resource: about, spanProcessors: [errors, eachSays, new spans.BatchSpanProcessor({ exporter: traces, ...batchOptions() })], metricReaders, logRecordProcessors, instrumentations });
  sdk.start();
  const ours = given(api);
  followLines(statusOf, ours.logs as never);
  giveWay(() => {
    say(BESIDE);
    stopFollowing(instrumentations, ours);
    void ours.traces?.shutdown().catch(() => {});
  });
  followBun(api);
  onBun(hono, api);
  onBun(elysia, api);
  followFastify(api);
  return sdk;
}
