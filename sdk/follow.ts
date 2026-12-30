/**
 * Starts OpenTelemetry in a process, for `register` and for the packages of the frameworks: what each of them says is what is
 * its own. Its requests, its queries and its calls go to Vigie from then on, with its metrics and what it logs with OpenTelemetry.
 */
import { syncBuiltinESMExports } from "node:module";
import { availableParallelism } from "node:os";
import { BESIDE, followImports, type Instrumentation, stopFollowing } from "./beside.ts";
import { leaving } from "./contexts.ts";
import { exportInParts } from "./in-parts.ts";
import { inTime } from "./leaving.ts";
import { followLibraries, importing, openTelemetry } from "./libraries.ts";
import { type Library, onBun, onNode } from "./modules.ts";
import { place } from "./options.ts";
import { measureHeap, measureProcess, type Meter, metricViews, patchGiven, type Patches } from "./outside.ts";
import { giveWay, isFollowed } from "./place.ts";
import { unsent } from "./quietly.ts";
import { batchOptions } from "./refusals.ts";
import { followLines } from "./refused-lines.ts";
import { say } from "./runtime.ts";
import { type Api } from "./servers.ts";
import { vigieSpans } from "./spans.ts";

type Provider = { shutdown(): Promise<void> };
type Global = Api & {
  trace: { getTracerProvider(): { getDelegate?(): Provider & { forceFlush?(): Promise<void> } } };
  metrics: { getMeterProvider(): object; getMeter(name: string): Meter };
  logs: { getLoggerProvider(): object };
};
export type Follow = {
  url: string;
  key?: string;
  /** Who it is, in the names of OpenTelemetry. */
  resource: Readonly<Record<string, string | undefined>>;
  /** The package that follows it, on the metrics of its process. */
  by: string;
  /** The status that the framework answers an error with. */
  statusOf: (error: unknown) => unknown;
  /** What hears of each step before it is sent. */
  processors: () => readonly object[];
  /** What is said of a library, by the name it has in OpenTelemetry. */
  libraries?: Readonly<Record<string, { enabled?: boolean; [option: string]: unknown }>>;
  /** Modules that are followed where they are required, and let be where they are imported. */
  onlyRequired?: readonly string[];
  /** The libraries that OpenTelemetry does not follow, and Vigie does. */
  ours?: readonly Library<never>[];
  /** Requests that nobody looks at. */
  isLeftOut?: (path: string, method?: string) => boolean;
  /** The id of this instance, where its host gives one. By itself each start has another, and `OTEL_SERVICE_NAME` wins over the name. */
  instance?: string;
};
export type Followed = {
  otel: Global;
  /** Somebody else follows the requests of this app. */
  isBeside: boolean;
  flush(): Promise<unknown>;
  shutdown(): Promise<unknown>;
};

const OFF = { enabled: false };
export function follow({ url, key, resource, by, statusOf, processors, libraries = {}, onlyRequired = [], ours = [], isLeftOut = () => false, instance }: Follow): Followed {
  const { env } = process;
  // Every second, as all that we send. By itself it waits for five, while someone looks at an empty page.
  env.OTEL_BLRP_SCHEDULE_DELAY ??= "1000";
  const otel = openTelemetry<Global>();
  const to = (signal: string) => ({ url: `${url}/otlp/v1/${signal}`, ...(key && { headers: { authorization: `Bearer ${key}` } }) });
  const about = otel.resourceFromAttributes(Object.fromEntries(Object.entries(resource).concat([["service.instance.id", instance]]).filter(([, value]) => value)));
  const metricReaders = [new otel.PeriodicExportingMetricReader({ exporter: inTime(new otel.OTLPMetricExporter(to("metrics")), url), exportIntervalMillis: 30_000 })];
  // What the app says with OpenTelemetry itself. The lines of its logger are heard in `loggers.ts`.
  const logRecordProcessors = [new otel.BatchLogRecordProcessor({ exporter: exportInParts(inTime(new otel.OTLPLogExporter(to("logs")), url)) })];
  const { origin } = new URL(url);
  const follows = (only?: string) =>
    followLibraries({
      // Every file read, every connection of a pool and every name looked up would be a span of its own.
      fs: OFF,
      net: OFF,
      dns: OFF,
      // They write a trace in what the app prints. Its lines are heard by the SDK.
      pino: OFF,
      winston: OFF,
      bunyan: OFF,
      // What is sent to Vigie is no call of the app.
      undici: { ignoreRequestHook: (request: { origin: string }) => request.origin === origin },
      http: { ignoreIncomingRequestHook: ({ url: asked = "", method }: { url?: string; method?: string }) => isLeftOut(asked.split("?")[0]!, method) },
      ...libraries,
    }, only);

  if (isFollowed()) {
    say(BESIDE);
    const [metrics, logs] = [new otel.MeterProvider({ resource: about, readers: metricReaders, views: metricViews() }), new otel.LoggerProvider({ resource: about, processors: logRecordProcessors })];
    // How the process is, and nothing of its requests.
    stopFollowing(follows("runtime-node").made, { metrics, logs });
    measureHeap(metrics.getMeter(by));
    followLines(statusOf, logs as never);
    return { otel, isBeside: true, flush: async () => {}, shutdown: () => Promise.all([metrics.shutdown(), logs.shutdown()]) };
  }

  const { hostDetector, osDetector, processDetector, envDetector } = otel;
  const named = !instance ? {} : { serviceName: resource["service.name"], ...(!env.OTEL_NODE_RESOURCE_DETECTORS && { resourceDetectors: [processDetector, hostDetector, osDetector, envDetector] }) };
  const sdk = new otel.NodeSDK({ resource: about, spanProcessors: [...processors(), vigieSpans({ url, key }, { ...batchOptions(), leaving })], metricReaders, views: metricViews(), logRecordProcessors, ...named });
  sdk.start();
  const held = { metrics: otel.metrics.getMeterProvider(), logs: otel.logs.getLoggerProvider(), traces: otel.trace.getTracerProvider().getDelegate?.() };
  const theirs = follows();
  const added: Instrumentation[] = process.versions.bun ? [] : ours.map((each) => onNode(otel.InstrumentationBase, each, otel));
  if (process.versions.bun) for (const each of ours) onBun(each, otel);
  else followImports([...theirs.names.filter((name) => !onlyRequired.includes(name)), ...ours.map(({ name }) => name)], importing());
  measureProcess(otel.metrics.getMeter(by), availableParallelism());
  measureHeap(otel.metrics.getMeter(by));
  // What the app gives of its own, for Bun, which tells nobody that it was loaded.
  place().patch = (modules) => {
    for (const name of Object.keys(modules)) theirs.of(name);
    const done = patchGiven(theirs.made as readonly Patches[], modules);
    syncBuiltinESMExports();
    return done;
  };
  // A framework that hides more says how it hears them.
  const { hearOwn = () => followLines(statusOf, held.logs as never) } = place();
  hearOwn();
  giveWay(() => {
    say(BESIDE);
    stopFollowing([...theirs.made, ...added], held);
    void held.traces?.shutdown().catch(unsent);
  });
  return { otel, isBeside: false, flush: async () => held.traces?.forceFlush?.(), shutdown: () => sdk.shutdown() };
}
