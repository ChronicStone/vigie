/**
 * What the instrumentations of OpenTelemetry say to the world by themselves. A step for a call to somebody else holds its
 * whole address, with the customer or the token that is in it, and the call carries `traceparent` to them. Here the step
 * stays, with whom it was asked of and how it went, and the rest does not.
 */
import { quietly } from "./quietly.ts";

type Attributes = Record<string, unknown>;
type Step = { kind?: number; name?: string; attributes?: Attributes };
type Inject = (context: { getValue(key: symbol): unknown }, ...rest: unknown[]) => void;
type Propagation = { inject: Inject; [QUIET]?: boolean };

const CLIENT = 2;
const SPAN = Symbol.for("OpenTelemetry Context Key SPAN");
const API = Symbol.for("opentelemetry.js.api.1");
const QUIET: unique symbol = Symbol.for("vigie.quiet") as never;
const ADDRESS = ["url.full", "url.path", "url.query", "http.url", "http.target"];
export const isCall = ({ kind, attributes }: Step) => kind === CLIENT && (attributes?.["http.request.method"] ?? attributes?.["http.method"]) !== undefined;

/** `isOwn`: says of a host that it is one of the app's own. They get the trace, so that it goes on there, and their addresses are kept. `stops` hears of a host that does not get it. */
export function quietOutside(isOwn: (host: string) => boolean, stops: (host: string) => void = () => {}) {
  const hostOf = ({ attributes }: Step) => String(attributes?.["server.address"] ?? attributes?.["net.peer.name"] ?? "");
  const isKnown = (step: Step) => isOwn(hostOf(step));
  /** Whatever writes the header, and however the app chose it: the SDK registers it after the instrumentations, so it is looked for as a step begins, which is before anything is written. */
  function keepIn() {
    const propagation = (globalThis as { [API]?: { propagation?: Propagation } })[API]?.propagation;
    if (!propagation || propagation[QUIET]) return;
    const inject = propagation.inject.bind(propagation);
    propagation[QUIET] = true;
    propagation.inject = (context, ...rest) => {
      const step = context.getValue(SPAN) as Step | undefined;
      // What goes to a queue is written under another kind of step, and goes on as before.
      if (!step || !isCall(step) || isKnown(step)) inject(context, ...rest);
      else stops(hostOf(step));
    };
  }
  return {
    onStart: () => keepIn(),
    onEnd(span: object) {
      const step = span as Step;
      if (isCall(step) && !isKnown(step)) for (const name of ADDRESS) delete step.attributes![name];
    },
    forceFlush: async () => {},
    shutdown: async () => {},
  };
}

type Definition = { name: string; patch?: (exports: unknown, version?: string) => unknown };
export type Patches = { getModuleDefinitions?(): Definition[]; isEnabled?(): boolean };
/**
 * An instrumentation waits to be told that its module is loaded. Bun tells it of a `require` only, and a compiled binary of
 * nothing, so it is given the module itself. The app gives those that it installs: nothing else finds them in a binary.
 */
export function patchGiven(all: readonly Patches[], given: Readonly<Record<string, unknown>>): string[] {
  const done: string[] = [];
  const modules: Readonly<Record<string, unknown>> = { ...poolOf(given.pg), ...given };
  for (const each of all) {
    if (each.isEnabled?.() === false) continue;
    for (const { name, patch } of each.getModuleDefinitions?.() ?? []) {
      const module = Object.hasOwn(modules, name) ? modules[name] : undefined;
      if (!module || !patch) continue;
      // What `import * as` gives cannot be written to. What it holds as its default can.
      const { default: own } = module as { default?: unknown };
      patch((module as { [Symbol.toStringTag]?: string })[Symbol.toStringTag] === "Module" && own ? own : module);
      done.push(name);
    }
  }
  return done;
}

type Pg = { Pool?: object; default?: Pg };
/** `pg` makes its own Pool from the one of `pg-pool`, where its connections are counted, and an app only has `pg`. */
function poolOf(pg: unknown): object {
  const { Pool } = (pg as Pg | undefined)?.default ?? (pg as Pg | undefined) ?? {};
  const pool = Pool && Object.getPrototypeOf(Pool);
  return typeof pool?.prototype?.connect === "function" ? { "pg-pool": pool } : {};
}

type Result = { observe(metric: object, value: number, attributes?: Attributes): void };
export type Meter = {
  createObservableCounter(name: string, options: object): object;
  createObservableGauge(name: string, options: object): object;
  createObservableUpDownCounter(name: string, options: object): object;
  addBatchObservableCallback(callback: (result: Result) => void, metrics: object[]): void;
};
/** Two reads closer than this say nothing of how busy it is between them. */
const SHORTEST_MS = 100;
/** The CPU and the memory of this process, which no instrumentation sends unless it is asked for those of the whole machine too. */
export function measureProcess(meter: Meter, cores: number, { now = () => performance.now(), usage = () => process.cpuUsage(), memory = () => process.memoryUsage.rss() } = {}): void {
  const time = meter.createObservableCounter("process.cpu.time", { description: "CPU time used by this process", unit: "s" });
  const busy = meter.createObservableGauge("process.cpu.utilization", { description: "Share of the CPU of this machine that this process uses", unit: "1" });
  const held = meter.createObservableGauge("process.memory.usage", { description: "Memory this process holds", unit: "By" });
  const read = () => {
    const { user, system } = usage();
    return { user, system, at: now() };
  };
  let last = read();
  let share: number | undefined;
  meter.addBatchObservableCallback((result) => quietly(() => {
    const next = read();
    const passed = next.at - last.at;
    if (passed >= SHORTEST_MS) {
      share = (next.user + next.system - last.user - last.system) / (passed * 1_000 * cores);
      last = next;
    }
    result.observe(time, next.user / 1e6, { "process.cpu.state": "user" });
    result.observe(time, next.system / 1e6, { "process.cpu.state": "system" });
    if (share !== undefined) result.observe(busy, share);
    result.observe(held, memory());
  }), [time, busy, held]);
}

type Reads = { _collectors?: { scrape?: unknown }[] };
/**
 * On Bun, OpenTelemetry reads the heap by a walk over every object that is alive: some 75 ms of processor for a million of them, while
 * the app answers nobody. `measureHeap` says the same of the one space that Bun has.
 */
export function leaveOutWalks(follows: object): void {
  const told = follows as Reads;
  if (process.versions.bun && told._collectors) told._collectors = told._collectors.filter(({ scrape }) => !String(scrape).includes("getHeapSpaceStatistics"));
}
const SPACE = { "v8js.heap.space.name": "old_space" };
/** On Bun, by the names that it has on Node.js. */
export function measureHeap(meter: Meter): void {
  if (!process.versions.bun) return;
  const size = meter.createObservableUpDownCounter("v8js.memory.heap.space.size", { description: "Total heap memory size pre-allocated for a heap space.", unit: "By" });
  const used = meter.createObservableGauge("v8js.memory.heap.used", { description: "Heap Memory size allocated.", unit: "By" });
  const free = meter.createObservableGauge("v8js.memory.heap.space.available_size", { description: "Heap space available size.", unit: "By" });
  const held = meter.createObservableGauge("v8js.memory.heap.space.physical_size", { description: "Committed size of a heap space.", unit: "By" });
  meter.addBatchObservableCallback((result) => {
    const { heapTotal, heapUsed } = process.memoryUsage();
    result.observe(size, heapTotal, SPACE);
    result.observe(used, heapUsed, SPACE);
    result.observe(free, Math.max(0, heapTotal - heapUsed), SPACE);
    result.observe(held, heapTotal, SPACE);
  }, [size, used, free, held]);
}

/** Bun answers these two with what is not true of it: a loop that never waits, or that does nothing else. An aggregation of `1` leaves a metric out. */
export const metricViews = () => (process.versions.bun ? ["nodejs.eventloop.time", "nodejs.eventloop.utilization"].map((instrumentName) => ({ instrumentName, aggregation: { type: 1 } })) : []);
