/**
 * Where what is said goes. A definition holds no address: it looks for whoever connected in this process, on `globalThis`,
 * under a symbol that carries the version of this agreement. Two copies of the SDK, in ESM and in CJS, find the same one.
 */
import { around } from "#ambient";
import { say } from "./say.ts";
import { type Fields, meaningOf } from "./schema.ts";
import { type Kept } from "./words.ts";

export { refused, say } from "./say.ts";

/** Changes only when two versions could not understand each other. */
export const PROTOCOL = 1;
export const VERSION = "2.2.0";

/** What a definition is, for whoever sends it and for whoever reads it. */
export type Told = { is: "event" | "span" | "gauge" | "counter" | "histogram"; id: string; fields: Fields; client: boolean; at?: string; /** The group it was written in. */ about?: Kept & { id: string } } & Kept;
export type Wire = Record<string, unknown>;
export type Begun = { within<T>(work: () => T): T; step<T>(name: string, work: () => T): T; end(fields: Wire, error?: { is: unknown }): void };
/** The whole agreement between definitions and what sends them. `raw`: as it was given, for a test. */
export type Runtime = {
  version: string;
  side: "server" | "client";
  /** `time`: when it happened, which may be before the start. */
  emit(told: Told, fields: Wire, raw: object, time: number): void;
  begin(told: Told, raw: object, time: number): Begun;
  measure(told: Told, fields: Wire, raw: object, time: number): void;
  /** Written by `connect` when it has ended. */
  over?: boolean;
};
/** What is true around the code that runs. An adapter fills it from its request or its job. */
export type Ambient = {
  trace?: string;
  /** The trace of the request or the job that asked for this one, maybe days ago, in another app. */
  cause?: string;
  /** The trace of the very first one, however many came between: it finds every step of one order at once. */
  root?: string;
  span?: string;
  user?: string;
  request?: string;
  run?: { kind: string; id?: string; attempt?: number; queue?: string };
  context?: Wire;
};

/** The store itself, for a library that says its work on a channel of Node: `channel.start.bindStore(store, …)`. Undefined in a page. */
export const store = around.storage;
/** What Vigie sees by itself, said by an adapter: a request, a job. It is not one of your events, so it has no definition, and it carries your contexts too. */
export const saw = (operation: string, fields: Wire, time = Date.now()) => {
  const at = ambient();
  const all = { ...carried(), ...fields };
  to(operation, (runtime) => within(at, () => runtime.emit({ is: "event", id: operation, fields: {}, client: false }, all, {}, time)));
};
/** What your contexts say now, for what is recorded around this code. */
export function carried(): Wire {
  let all: Wire = {};
  for (const read of shared().carried.values()) quietly(() => { all = { ...all, ...read() }; });
  return all;
}

type Held = (runtime: Runtime) => void;
type Shared = {
  runtime?: Runtime;
  held: Held[];
  lost: number;
  definitions: Map<string, Told>;
  contexts: Map<string, () => Wire>;
  /** What each context says now, checked and in the units of Vigie. For what Vigie records by itself: a request, a job, a page. */
  carried: Map<string, () => Wire>;
  /** What the values of the contexts are. */
  around: Map<string, Fields>;
  surrounds: (() => Ambient | undefined)[];
  /** This process has begun a request or a job, so what is said outside of any may be about one person. */
  serves?: boolean;
  /** What `vigie.job`, `vigie.alert` and the others said, in order. */
  defined: object[];
  /** While definitions are read: hears each one, with the stack that says at which line. */
  note?: (definition: object, stack: string) => void;
};
type Everyone = { connected: { protocol: number; version: string }[] };
const on = globalThis as unknown as Record<symbol, unknown>;
const at = <T>(name: string, made: () => T) => (on[Symbol.for(name)] ??= made()) as T;
export const shared = () => at<Shared>(`vigie@${PROTOCOL}`, () => ({ held: [], lost: 0, definitions: new Map(), contexts: new Map(), carried: new Map(), around: new Map(), surrounds: [], defined: [] }));
/** All that never changes, so that two versions can at least say that they do not agree. */
const everyone = () => at<Everyone>("vigie", () => ({ connected: [] }));

const MOST = 200;
const PATIENCE = 5_000;
const environment = (): string | undefined => { try { return process.env.NODE_ENV; } catch { return undefined; } };
export const inDevelopment = () => environment() !== "production" && environment() !== "test";
/** Telemetry must never cost the app what it was doing. */
export const quietly = (run: () => void) => { try { run(); } catch (error) { say(`Something went wrong here, and your app goes on: ${error instanceof Error ? error.message : String(error)}`); } };

/** `fresh`: what waited is dropped, not handed over. For a test. */
export function connect(runtime: Runtime, fresh = false): () => void {
  const all = shared();
  if (fresh) all.held.length = all.lost = 0;
  const before = all.runtime;
  all.runtime = runtime;
  const me = { protocol: PROTOCOL, version: runtime.version };
  everyone().connected.push(me);
  for (const send of all.held.splice(0)) quietly(() => send(runtime));
  if (all.lost) say(`${all.lost} events came before the start and did not fit in the ${MOST} that wait.`);
  all.lost = 0;
  // A test takes the place of the app that runs, and gives it back.
  return () => { runtime.over = true; if (all.runtime === runtime) all.runtime = before?.over ? undefined : before; everyone().connected.splice(everyone().connected.indexOf(me), 1); };
}

/** Somebody is connected, and not with this agreement. */
function cannotTalk(id: string): boolean {
  const other = everyone().connected.find(({ protocol }) => protocol !== PROTOCOL);
  if (other) say(`${id} was not sent. It is defined with @vigiejs/sdk ${VERSION}, and this app connects with ${other.version}. Keep one: npm ls @vigiejs/sdk`, "error");
  return Boolean(other);
}
let patience: ReturnType<typeof setTimeout> | undefined;
/** Hands it over now, or as soon as this process is connected. */
export function to(id: string, send: (runtime: Runtime) => void) {
  const all = shared();
  if (all.runtime) return quietly(() => send(all.runtime!));
  if (cannotTalk(id)) return;
  if (all.held.push(send) > MOST) { all.held.shift(); all.lost++; }
  if (environment() === "test") return;
  patience ??= setTimeout(() => { patience = undefined; if (!all.runtime && all.held.length && !cannotTalk(id)) say(`${id} went nowhere: this process is not connected. Call vigie.start({ service, url }) once when it starts, or add the Vigie provider of your framework.`); }, PATIENCE);
  (patience as { unref?: () => void }).unref?.();
}

/** The values of the contexts, by the name of the field: the nearest first. */
export function given(): Wire {
  let all: Wire = {};
  for (const read of shared().contexts.values()) quietly(() => { all = { ...all, ...read() }; });
  return { ...all, ...ambient().context };
}
export function ambient(): Ambient {
  const mine = around.get() as Ambient | undefined;
  let all: Ambient = {};
  for (const read of shared().surrounds) quietly(() => { all = { ...all, ...read() }; });
  return { ...all, ...mine };
}
/** For the adapter of a framework that keeps its own store: says what is around the code that runs, each time it is asked. */
export const surround = (read: () => Ambient | undefined) => void shared().surrounds.push(read);
/** What goes with a job into its queue, and what comes out of it in another process: its trace, and what was said of the customer. */
export const pack = (): string => { const { trace, root = trace, span, user, context } = ambient(); return JSON.stringify({ trace, root, span, user, context }); };
export function unpack(text: unknown): Ambient {
  try {
    const { trace, root, user, context } = JSON.parse(String(text)) as Ambient;
    return { cause: trace, root, user, context: { ...context } };
  } catch {
    return {};
  }
}
/** The first one around some work also opens its context: one object, so what is learned on the way is known until the end, and by nobody else. */
export const within = <T>(more: Ambient, work: () => T): T => around.run({ context: {}, ...(around.get() as Ambient | undefined), ...more }, work);
/** For whoever follows the requests and the jobs: one begins. */
export const serves = () => void (shared().serves = true);
/** On a server, inside a request or a job: for it alone. In a page, and in a server before its first request, for the whole process. After it, a message of a WebSocket would name its customer on the requests of all the others. */
export function learn(name: string, read: () => Wire) {
  const here = typeof document === "undefined" ? ambient().context : undefined;
  if (here) Object.assign(here, read());
  else if (shared().serves) say(`"${name}" was set outside a request and outside a job, so it is not kept: it would be on the requests of others. Around a message of a WebSocket or a loop of your own, use run({ … }, work).`);
  else shared().contexts.set(name, read);
}

/** What makes two definitions of one name disagree: a package that is read twice, in ESM and in CJS, agrees with itself. */
const gist = ({ is, fields }: Told) => JSON.stringify([is, Object.entries(fields).map(([name, schema]) => [name, meaningOf(schema).kind, meaningOf(schema).unit])]);
/** Remembers what this process can say, so it can be told before the first event. A file that runs again takes its own place. */
export function define(told: Told) {
  const { definitions } = shared();
  const known = definitions.get(told.id);
  if (inDevelopment()) {
    told.at = placeOf(new Error().stack);
    if (known && known.at !== told.at && gist(known) !== gist(told)) say(`${told.id} means two things: one in ${known.at}, one in ${told.at}. Both are sent under that name, and Vigie believes the second one. Rename one.`);
  }
  definitions.set(told.id, told);
  shared().note?.(told, new Error().stack ?? "");
}
/** The file that called us, without what a dev server adds to its address to read it again. */
function placeOf(stack = ""): string | undefined {
  const lines = stack.split("\n").filter((line) => /[/\\]/.test(line)).map((line) => line.match(/((?:file|https?):\/\/[^\s)]+|\/[^\s):]+[^\s)]*)/)?.[1]?.replace(/[?#][^:]*/, "").replace(/:\d+(:\d+)?$/, "").replace(/^file:\/\//, ""));
  const ours = lines[0]?.replace(/[^/\\]+$/, "");
  return lines.find((line) => line && !line.startsWith(ours!));
}
