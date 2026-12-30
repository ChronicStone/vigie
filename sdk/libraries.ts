/**
 * OpenTelemetry as `@vigiejs/sdk` holds it, in files of its own: its SDK, and one for each library that it follows. That one is
 * read when the app loads the library, so an app pays for what it uses and for nothing else.
 */
import { createRequire } from "node:module";
import { type Instrumentation, lettingThrough } from "./beside.ts";
import { type Base } from "./modules.ts";
import { leaveOutWalks, type Meter } from "./outside.ts";
import { isOurs } from "./place.ts";
import { quietly } from "./quietly.ts";

type Does = (exports: object, name: string, folder?: string) => object;
type Follows = Instrumentation & { _onRequire(module: object, exports: object, name: string, folder?: string): object };
type Provider = { shutdown(): Promise<void> };
export type OpenTelemetry<Api> = Api & {
  InstrumentationBase: Base;
  NodeSDK: new (options: object) => Provider & { start(): void };
  MeterProvider: new (options: object) => Provider & { getMeter(name: string): Meter };
  LoggerProvider: new (options: object) => Provider;
  PeriodicExportingMetricReader: new (options: object) => unknown;
  BatchLogRecordProcessor: new (options: object) => object;
  OTLPLogExporter: new (options: object) => { export(all: object[], done: (result: object) => void): void };
  OTLPMetricExporter: new (options: object) => object;
  resourceFromAttributes(attributes: object): object;
} & Record<"envDetector" | "hostDetector" | "osDetector" | "processDetector", object>;
type Hooks = { metrics: { getMeterProvider(): object }; ImportHook: new (names: readonly string[], options: { internals: true }, does: Does) => unknown; Required: { getInstance(): { register(name: string, does: Does): unknown } } };

type Held = { base(): unknown; libraries: Record<string, { modules: readonly string[]; read(): { Follows: new (config: object) => Follows } }> };
const beside = createRequire(import.meta.url);
/** Bun, and what makes one file of an app, read the name that is written here. Node.js has no `require` in a module. */
const held = () => (typeof require === "function" ? require("#opentelemetry/index.cjs") : beside("#opentelemetry/index.cjs")) as Held;
/** What tells of each module that the app imports. */
export const importing = () => beside.resolve("#opentelemetry/hook.cjs");
export const openTelemetry = <Api>() => held().base() as OpenTelemetry<Api>;

/** Those that Vigie follows only when `OTEL_NODE_ENABLED_INSTRUMENTATIONS` names them, as OpenTelemetry does. */
const ASKED = new Set(["fs", "host-metrics"]);
/** Of Lambda, which says itself that it runs there. */
const isThere = (name: string) => name !== "aws-lambda" || Boolean(process.env._HANDLER && process.env.LAMBDA_TASK_ROOT);
const namesIn = (list: string | undefined) => list?.split(",").map((name) => name.trim());
/** Built in Node.js, or in the global scope: it is there before anything of the app. */
const isAlways = (modules: readonly string[]) => !modules.length || modules.some((name) => name === "http");

export type Libraries = {
  /** Those that follow something by now. */
  made: Instrumentation[];
  /** The modules that they wait for, for the hook that tells of what is imported. */
  names: string[];
  /** Follows a library now, for whoever gives it. */
  of(module: string): void;
};
/** `configs`: what is said of each, by the name it has in OpenTelemetry. `only`: this one and no other. */
export function followLibraries(configs: Readonly<Record<string, { enabled?: boolean; [option: string]: unknown }>>, only?: string): Libraries {
  const { base, libraries } = held();
  const { ImportHook, metrics, Required } = base() as Hooks;
  const [chosen, refused = []] = [namesIn(process.env.OTEL_NODE_ENABLED_INSTRUMENTATIONS || undefined), namesIn(process.env.OTEL_NODE_DISABLED_INSTRUMENTATIONS)];
  const isWanted = (name: string) => {
    if (only) return name === only && !refused.includes(name);
    const { enabled } = configs[name] ?? {};
    return enabled ?? (!refused.includes(name) && (chosen ? chosen.includes(name) : !ASKED.has(name)) && isThere(name));
  };

  const made = new Map<string, Follows>();
  const make = (name: string): Follows => {
    const { Follows } = libraries[name]!.read();
    const follows = new Follows(configs[name] ?? {});
    leaveOutWalks(follows);
    // Some make their metrics only once they are told where to, as the SDK of OpenTelemetry does.
    follows.setMeterProvider(metrics.getMeterProvider());
    lettingThrough([follows], () => !isOurs());
    made.set(name, follows);
    return follows;
  };
  const hooks = Required.getInstance();
  const wanted = Object.entries(libraries).flatMap(([name, { modules }]) => (isWanted(name) ? [[name, modules] as const] : []));
  for (const [name, modules] of wanted) {
    if (only || isAlways(modules)) {
      quietly(() => make(name));
      continue;
    }
    // Once it is made it hears of the next ones by itself. Of this one it was too late.
    const first: Does = (exports, as, folder) => {
      if (made.has(name) || !isOurs()) return exports;
      return quietly(() => {
        const follows = make(name);
        return (follows._modules ?? []).filter((one) => as === one.name || as.startsWith(`${one.name}/`)).reduce((now, one) => follows._onRequire(one, now, as, folder), exports);
      }) ?? exports;
    };
    for (const one of modules) hooks.register(one, first);
    // It says to who comes later what was imported already, this one too.
    new ImportHook(modules, { internals: true }, (exports) => (made.has(name) || !isOurs() || quietly(() => make(name)), exports));
  }
  return {
    get made() {
      return [...made.values()];
    },
    names: wanted.flatMap(([, modules]) => modules),
    of(module) {
      for (const [name, modules] of wanted) if (modules.includes(module) && !made.has(name)) make(name);
    },
  };
}
