/** The request that the code is in, on a server that makes pages: one for this package and for the SDK of the app, which asks for it here. */
import { type AsyncLocalStorage } from "node:async_hooks";
import { builtin, leftOut } from "./runtime.ts";

export type Fields = Record<string, unknown>;
export type Other = { spanContext(): { traceId: string; spanId: string }; kind?: number; attributes?: Fields; updateName(name: string): void; setAttribute(name: string, value: string): void; recordException(error: Error): void };

/** One answer that is being made: its trace, its stages, and what went wrong in it. Told once, when its last byte left. */
export type Answering = {
  trace: string;
  span: string;
  parent?: string;
  start: number;
  method: string;
  path: string;
  /** Where it was asked: the name of this site, as the browser wrote it. */
  host?: string;
  route?: string;
  /** Asked when it is over, for one that nobody named. */
  find?: () => string | undefined;
  /** A page was rendered in it, or found already made. */
  isPage?: boolean;
  isFile?: boolean;
  /** The app made it now, also when nobody saw it render. */
  isMade?: boolean;
  /** Who tells it: the one who sees its last byte. */
  taken?: boolean;
  /** All that its server does is followed, and the answer as that one gives it is what ends. */
  isHeld?: boolean;
  /** Of an answer that Node sends: told once the last byte left. */
  ends?: (status: number) => void;
  /** OpenTelemetry has a request for it already, so this is only what the page adds. */
  followed?: boolean;
  /** That one, until it was given what is known here. */
  other?: Other;
  told?: boolean;
  /** Of one whose caller left before its answer: the app has answered now, to nobody. */
  answered?: () => void;
  /** What each stage took, for its own event. */
  facts: Fields;
  loaders: { name: string; ms: number }[];
  calls: number;
  error?: { name: string; message: string; stack?: string };
  extra: Fields;
  /** What the app says once in it, such as its customer, with `context` of the SDK. */
  said: Fields;
  /** When all that the page needs was there: what comes next is the render. */
  loaded?: number;
  /** The stage that goes on: what it calls is its own. */
  within: string;
  /** The first address that this stage called, for one that nobody named. */
  called?: string;
};

const HELD = Symbol.for("vigie.answering");
const shared = globalThis as { [HELD]?: AsyncLocalStorage<Answering> };

const Storage = builtin("node:async_hooks")?.AsyncLocalStorage;
/** Without it, at the edge, a request is still told, and what its parts did is not. */
const held = (shared[HELD] ??= Storage && new Storage<Answering>());
export const storage = held;
export const inside = () => held?.getStore();
export const within = <Out>(one: Answering, run: () => Out) => (held ? held.run(one, run) : run());
/** For the rest of what this request does. */
export const enter = (one: Answering) => held?.enterWith(one);

/** Of a view, the answer itself. */
export function rootOf(one: Answering): Answering {
  const under = Object.getPrototypeOf(one) as Answering | null;
  return under && under !== Object.prototype ? rootOf(under) : one;
}

/** `unit`: which request this is, so that nothing of it is on another. */
export type Around = { unit: object; trace: string; span?: string; context: Fields };
const FOLLOWED = Symbol.for("vigie.spans");
const spans = globalThis as { [FOLLOWED]?: () => Around | undefined };
/** For a framework that follows its own requests: it knows better than Node which one the code is in. */
export const knownBySpans = (read: () => Around | undefined) => void (spans[FOLLOWED] = read);
/** The request that the code is in, for the SDK of the app: both have the same one. */
export function around(): Around | undefined {
  const one = inside();
  const known = spans[FOLLOWED]?.();
  if (known || !one) return known;
  const { said } = rootOf(one);
  // Another one tells this request, so its span is the one that is there.
  return { unit: said, trace: one.trace, span: one.followed && one.within === one.span ? one.parent : one.within, context: said };
}
/** What the contexts of the app say in one request, when the app has the SDK. The names go too, so that Vigie knows them from what a library writes. */
export function saysOf(said: Fields): { fields: Fields; onSpan: Fields } {
  let fields: Fields = {};
  try {
    fields = (globalThis as { [sdk: symbol]: { says?: (one: { context: Fields }) => Fields } | undefined })[Symbol.for("vigie@1")]?.says?.({ context: said }) ?? {};
  } catch (error) {
    leftOut(error);
  }
  const names = Object.keys(fields);
  return { fields, onSpan: names.length ? { ...fields, "vigie.says": names.join() } : {} };
}
