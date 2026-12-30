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
export const VERSION = "2.4.0";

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
  /** What Vigie sees by itself, whole already: it gets the time and which app this is, and nothing else. */
  record?(event: Wire, time: number): void;
  /** Where it sends. There and empty, it is nowhere: what is said is printed or heard by a test, and nothing is asked only to be sent. */
  url?: string | undefined;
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
  /** What the contexts said of it where it was asked for: a worker may never read the file that defines them. */
  said?: Wire;
};
/** What an adapter says: with it, which request or which job this is, once it knows. */
export type Around = Ambient & { unit?: unknown };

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
  let all: Wire = { ...ambient().said };
  for (const read of shared().carried.values()) quietly(() => { all = { ...all, ...read() }; });
  return all;
}

/** For each context, as it is defined. A page that has none carries nothing of it. */
export function carry(name: string, read: () => Wire): void {
  const all = shared();
  all.carried.set(name, read);
  all.says ??= (one) => within(one, carried);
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
  surrounds: (() => Around | undefined)[];
  /** What `defineJob`, `defineAlert` and the others said, in order. */
  defined: object[];
  /** What the contexts say in one request, for `@vigiejs/web`, which holds it. */
  says?: (one: Ambient) => Wire;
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
/** Telemetry must never cost the app what it was doing. The class of the error alone: its words can hold a query and its values. */
export const quietly = (run: () => void) => { try { run(); } catch (error) { say(`Something went wrong here, and your app goes on: ${(error as Error | null)?.name}`); } };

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

/** Whether there is a Vigie, as far as this process has said. Without one, no queue and no database is asked how it stands. */
export function isRead(): boolean {
  const { runtime } = shared();
  return !runtime || !("url" in runtime) || Boolean(runtime.url);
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

/** All that is known here, for work that goes on in this process, and is written down nowhere. */
export function whole(): string | undefined {
  const { trace, root = trace, user, context } = ambient();
  const one = { trace, root, user, context: some(context ?? {}), said: some(carried()) };
  return Object.values(one).some(Boolean) ? JSON.stringify(one) : undefined;
}
/** For what goes to another company: which request asked, and nothing of the customer. */
export function traceAlone(): string | undefined {
  const { trace, root = trace } = ambient();
  return trace && JSON.stringify({ trace, root });
}

/** The values of the contexts, by the name of the field: the nearest first. */
export function given(): Wire {
  let all: Wire = {};
  for (const read of shared().contexts.values()) quietly(() => { all = { ...all, ...read() }; });
  return { ...all, ...ambient().context };
}
/** What the adapters say of it. */
function surroundings(): Around {
  let all: Around = {};
  for (const read of shared().surrounds) quietly(() => { all = { ...all, ...read() }; });
  return all;
}
export const ambient = (): Ambient => around.over(surroundings()) as Ambient;
/** A job has what the `run` around it said: a copy, so that what is learned in one is not on the next. */
export const brought = (unit?: unknown): Wire => ({ ...(around as { given?: (unit: unknown) => object | undefined }).given?.(unit) });
/** For the adapter of a framework that keeps its own store: says what is around the code that runs, each time it is asked. */
export const surround = (read: () => Around | undefined) => void shared().surrounds.push(read);
/** An id is known by its name: `id`, `customerId`, `account_id`. */
const ID = /^id$|[a-z\d]I[dD]$|[._-]id$/;
const isId = (value: unknown) => typeof value === "number" || (typeof value === "string" && /^[^\s@]{1,128}$/.test(value));
/** What may be kept with a job, in a queue or a table that lives longer than the work: which customer, by an id, and what has a few values only. A name or an e-mail has no way in. */
const lasting = (values: Wire = {}, fields: Fields = {}): Wire => Object.fromEntries(Object.entries(values).filter(([name, value]) => (ID.test(name) ? isId(value) : fields[name] && ["choice", "flag"].includes(meaningOf(fields[name]).kind!))));
const some = (values: Wire) => (Object.keys(values).length ? values : undefined);
/** What goes with a job into its queue, for `unpack` in another process: its trace, and which customer it is for. Nothing when nobody asks. */
export function pack(): string | undefined {
  const { trace, root = trace, user, context, said: before } = ambient();
  const { around: all, carried: reads } = shared();
  // It was packed before, by a process that knew what its fields mean.
  let said: Wire = { ...before };
  for (const [name, read] of reads) quietly(() => { said = { ...said, ...lasting(read(), all.get(name)) }; });
  const one = { trace, root, user: isId(user) ? user : undefined, context: some(lasting(context, Object.assign({}, ...all.values()) as Fields)), said: some(said) };
  return Object.values(one).some(Boolean) ? JSON.stringify(one) : undefined;
}
export function unpack(text: unknown): Ambient {
  try {
    const { trace, root, user, context, said } = JSON.parse(String(text)) as Ambient;
    return { cause: trace, root, user, context: { ...context }, said };
  } catch {
    return {};
  }
}
/** The first one around some work also opens its context: one object, so what is learned on the way is known until the end, and by nobody else. */
export const within = <T>(more: Ambient, work: () => T): T => around.run(more, work, surroundings);
/** Inside a request or a job: for it alone. Anywhere else a server may refuse. In a page there is one person, so it is for all of it. */
export function learn(name: string, said: Wire | (() => Wire)) {
  const read = () => (typeof said === "function" ? said() : said);
  if (!around.kept(name, said, read, surroundings)) shared().contexts.set(name, read);
}

/** The same for what no context defines. False: this is in no request and in no job, or in one that has left. */
export const keepHere = (name: string, said: Wire): boolean => around.kept(name, () => said, () => said, surroundings) === true;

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
  // A site that never starts opens what sends now, before its first event.
  ambient();
  shared().note?.(told, new Error().stack ?? "");
}
/** The file that called us, without what a dev server adds to its address to read it again. */
function placeOf(stack = ""): string | undefined {
  const lines = stack.split("\n").filter((line) => /[/\\]/.test(line)).map((line) => line.match(/((?:file|https?):\/\/[^\s)]+|\/[^\s):]+[^\s)]*)/)?.[1]?.replace(/[?#][^:]*/, "").replace(/:\d+(:\d+)?$/, "").replace(/^file:\/\//, ""));
  const ours = lines[0]?.replace(/[^/\\]+$/, "");
  return lines.find((line) => line && !line.startsWith(ours!));
}
