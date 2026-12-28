import { type AsyncLocalStorage } from "node:async_hooks";
import { cleaned, cleanedStack, pageAt, shapeOf, words } from "../known.ts";
import { builtin } from "./runtime.ts";
import { isOurs } from "./place.ts";
import { type Fields, sender } from "./send.ts";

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
  /** OpenTelemetry has a request for it already, so this is only what the page adds. */
  followed?: boolean;
  /** That one, until it was given what is known here. */
  other?: Other;
  told?: boolean;
  /** What each stage took, for its own event. */
  facts: Fields;
  loaders: { name: string; ms: number }[];
  calls: number;
  error?: { name: string; message: string; stack?: string };
  extra: Fields;
  /** When all that the page needs was there: what comes next is the render. */
  loaded?: number;
  /** The stage that goes on: what it calls is its own. */
  within: string;
  /** The first address that this stage called, for one that nobody named. */
  called?: string;
};

const HELD = Symbol.for("vigie.answering");
const shared = globalThis as { [HELD]?: AsyncLocalStorage<Answering> };
/** True the first time in this process: a build may have put this file in several of its own. */
export function once(what: string) {
  const name = Symbol.for(`vigie.once.${what}`);
  const all = globalThis as { [name: symbol]: boolean | undefined };
  if (all[name]) return false;
  return (all[name] = true);
}

const Storage = builtin("node:async_hooks")?.AsyncLocalStorage;
/** Without it, at the edge, a request is still told, and what its parts did is not. */
const held = (shared[HELD] ??= Storage && new Storage<Answering>());
export const storage = held;
export const inside = () => held?.getStore();
export const within = <Out>(one: Answering, run: () => Out) => (held ? held.run(one, run) : run());
/** For the rest of what this request does. */
export const enter = (one: Answering) => held?.enterWith(one);

export const now = () => performance.now();
export const when = (at: number) => performance.timeOrigin + at;
export const hex = (bytes: number) => Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (byte) => byte.toString(16).padStart(2, "0")).join("");
export const round = (ms: number) => Math.round(ms * 10) / 10;

type Other = { spanContext(): { traceId: string; spanId: string }; kind?: number; attributes?: Fields; updateName(name: string): void; setAttribute(name: string, value: string): void; recordException(error: Error): void };
type Api = { context?: { active(): { getValue(key: symbol): Other | undefined } }; trace?: unknown };
const opentelemetry = () => (globalThis as Record<symbol, Api | undefined>)[Symbol.for("opentelemetry.js.api.1")];
/** The app runs an OpenTelemetry of its own. It follows the calls, and nothing is said twice. */
export const isFollowed = () => Boolean(opentelemetry()?.trace);

const active = () => opentelemetry()?.context?.active().getValue(Symbol.for("OpenTelemetry Context Key SPAN"));

/** Its OpenTelemetry has a span for this request, which begins after Node says it does. Then this is a part of that one. */
export function join(one: Answering) {
  const other = one.followed ? undefined : active();
  if (!other) return;
  const { traceId, spanId } = other.spanContext();
  Object.assign(one, { trace: traceId, parent: spanId, followed: true, other });
}

/** The span of a server, for OpenTelemetry. */
const SERVER = 1;
/**
 * Who follows the requests of Node knows no route of a framework that it has not heard of. Said while its span is open.
 * True when that one now says all there is to say of a request that is no page.
 */
export function nameOther(one: Answering, status: number) {
  const { other, method } = one;
  one.other = undefined;
  // One of the app is for its own Vigie, or for another: it stays as the app made it.
  if (other?.kind !== SERVER || !isOurs()) return false;
  const said = other.attributes?.["http.route"];
  if (typeof said === "string") one.route ??= said;
  const { route } = placeOf(one);
  if (route && !said) {
    other.updateName(`${method} ${route}`);
    other.setAttribute("http.route", route);
  }
  // Of a page, it is said with the page. One that the app caught, and answered well after, is no failure of the request.
  if (one.error && !one.isPage && status > 499) other.recordException(one.error);
  return !one.isPage;
}

export function begin(method: string, address: string, traceparent?: string | null, start = now()): Answering {
  const [, trace, parent] = /^00-([\da-f]{32})-([\da-f]{16})-/.exec(traceparent ?? "") ?? [];
  const span = hex(8);
  const one: Answering = { trace: trace ?? hex(16), parent, span, within: span, start, method, host: /^[a-z]+:\/\/([^/]+)/i.exec(address)?.[1], path: address.replace(/^[a-z]+:\/\/[^/]+/i, "").replace(/[?#].*$/, "") || "/", facts: {}, loaders: [], calls: 0, extra: {} };
  join(one);
  return one;
}

type Stage = { name: string; kind?: string; from: number; to?: number; span?: string; failed?: boolean; more?: Fields; parent?: string };
export function tellStage(one: Answering, { name, kind, from, to = now(), span = hex(8), failed, more, parent = one.within }: Stage) {
  sender()?.send({ span: name, kind, trace_id: one.trace, span_id: span, parent_id: parent, time: when(from), durationMs: round(to - from), failed: failed || undefined, ...more });
}

/** Runs a part of the answer. `over` is told how long it took. */
export function stage<Out>(one: Answering, name: string, run: () => Out, over?: (ms: number) => void): Out {
  const [from, span] = [now(), hex(8)];
  const done = (failed: boolean) => {
    tellStage(one, { name, from, span, failed });
    over?.(round(now() - from));
  };
  // A view of the same answer in which this stage is the one that goes on.
  const view = Object.create(one, { within: { value: span } }) as Answering;
  let out: Out;
  try {
    out = within(view, run);
  } catch (error) {
    done(true);
    throw error;
  }
  if (typeof (out as { then?: unknown } | null | undefined)?.then !== "function") {
    done(false);
    return out;
  }
  return (out as Promise<unknown>).then(
    (value) => {
      done(false);
      return value;
    },
    (error) => {
      done(!isAnswer(error));
      throw error;
    },
  ) as Out;
}
/** A redirect and "not found" are thrown too, and are no error. */
const isAnswer = (thrown: unknown) => thrown instanceof Response || Boolean(thrown && typeof thrown === "object" && ("isRedirect" in thrown || "isNotFound" in thrown));

/** Of a server that is one file while someone writes the app: how to read a stack as its own files. */
let read = (stack: string) => stack;
export const readStacks = (by: typeof read) => void (read = by);
/** SvelteKit gives an error as an object with the same words. */
const isLikeError = (thrown: unknown): thrown is Error => typeof (thrown as Error | null)?.message === "string" && typeof (thrown as Error).name === "string";
/** What was thrown, without what was in its addresses. */
export const errorOf = (thrown: unknown) => {
  const { name, message, stack } = isLikeError(thrown) ? thrown : { name: "Error", message: String(thrown), stack: undefined };
  return { name, message: cleaned(message).slice(0, 500), stack: stack && cleanedStack(read(stack), message).slice(0, 8_000) };
};
export function failed(one: Answering, thrown: unknown, extra: Fields = {}) {
  const root = rootOf(one);
  if (root.error || isAnswer(thrown)) return;
  root.error = errorOf(thrown);
  Object.assign(root.extra, extra);
}
/** Of a view, the answer itself. */
export function rootOf(one: Answering): Answering {
  const under = Object.getPrototypeOf(one) as Answering | null;
  return under && under !== Object.prototype ? rootOf(under) : one;
}

/** What a request is called: its route, and what it is without one. */
function placeOf(one: Answering) {
  let { route } = one;
  try {
    route = (route ?? one.find?.())?.replace(/(?<=.)\/$/, "") || undefined;
  } catch {}
  // What a route is called is written in the app, also when it is the name of a file.
  for (const part of route?.split("/") ?? []) if (/^[\w-]+$/.test(part)) words.add(part);
  const page = route && pageAt(route, one.path);
  return { route: page, path: page === route ? shapeOf(one.path) : page };
}

export function tell(one: Answering, status: number) {
  if (one.told) return;
  one.told = true;
  if (nameOther(one, status)) return;
  const to = now();
  const { method, error, loaders, facts, extra, calls, trace, span, parent } = one;
  const { route, path } = placeOf(one);
  const slowest = loaders.toSorted((a, b) => b.ms - a.ms)[0];
  const isBroken = Boolean(error) || status > 499;
  const name = `${method} ${route ?? path}`;
  tellStage(one, { name: one.followed ? `render ${route ?? ""}`.trim() : name, kind: one.followed ? "internal" : "server", span, parent: parent ?? "", from: one.start, to, failed: isBroken, more: one.followed ? undefined : { "http.request.method": method, "http.route": route, "http.response.status_code": status } });
  sender()?.send({
    ...(one.followed ? { operation: "page.rendered" } : { method, status, outcome: isBroken ? "failed" : "succeeded" }),
    message: `${name} ${status}`, level: isBroken ? "error" : undefined, time: when(one.start), durationMs: round(to - one.start), trace_id: trace, span_id: span, "route.pattern": route, path,
    ...facts, "ssr.loaders": loaders.length || undefined, "ssr.slowestLoader": slowest?.name, "ssr.slowestLoaderMs": slowest?.ms, "ssr.calls": calls || undefined,
    ...extra, error,
  });
}

/** Tells the page which trace made it. Not in an answer that a cache may give to others: it would be the trace of someone else. */
export const traceHeader = (one: Answering) => `traceparent;desc="00-${one.trace}-${one.span}-01"`;
export const mayBeKept = (cacheControl: string | null | undefined) => /s-maxage|public|(?:^|[\s,])max-age=(?!0\b)/.test(cacheControl ?? "") && !/no-store|private/.test(cacheControl ?? "");

/** `TypeError: no price`, and where it was thrown: SvelteKit writes the text of an error. */
const PRINTED = /^\s*(\w*(?:Error|Exception)): (.*)\n\s+at /;
function asError(text: string | undefined) {
  const [, name, message] = PRINTED.exec(text ?? "") ?? [];
  return name ? Object.assign(new Error(message), { name, stack: text!.trim() }) : undefined;
}

/** What a render throws and catches is only written to the console, by React, Vue and Solid alike. */
export function readConsole() {
  if (!once("console")) return;
  const { error } = console;
  console.error = function (...said) {
    const one = inside();
    const thrown = one && (said.find((each) => each instanceof Error) ?? asError(said.find((each) => typeof each === "string" && PRINTED.test(each)) as string | undefined));
    if (thrown) failed(one, thrown, { "component.stack": (said.find((each) => typeof each?.componentStack === "string") as { componentStack: string } | undefined)?.componentStack.trim() });
    return error.apply(this, said);
  };
}
