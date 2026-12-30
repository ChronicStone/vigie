/**
 * What the lines that an app logs may say of an error. A framework writes a refusal down too: Fastify with the error, Adonis
 * with its words alone. Such a line keeps its level, its time, its trace, the kind of the error and its status, and says
 * nothing else of it. Any other line leaves as it is, at once.
 *
 * Whether an error is a refusal is known with the answer, so a line that carries one waits for that, and not longer than
 * `LONGEST`. All that logs with OpenTelemetry goes through `emit`, whichever logger the app has: it is the one place.
 */
import { notes } from "./notes.ts";
import { quietly } from "./quietly.ts";
import { type Around, isRefusal, kindOf, MOST, newRequest, type Request, requestOf, wordsOf } from "./requests.ts";
import { openLog } from "./recorder.ts";
import { isRequest, whenClosed } from "./work.ts";

type Texts = Record<string, unknown>;
export type Line = { body?: unknown; attributes?: Texts; exception?: unknown; context?: Around; timestamp?: unknown; observedTimestamp?: unknown };
type Logger = { emit(line: Line): void };
type Provider = { getDelegate?(): Provider; getLogger?(name: string): Logger };
type Carried = { key?: string; /** Its parts are the fields of the line. */ isSpread?: boolean; kind: string; status?: unknown; words: string[] };
type Global = { context?: { active(): Around }; logs?: Provider };

const LONGEST = 5_000;
/** Of an error whose parts are the fields of the line itself. */
const PARTS = ["stack", "message", "cause", "exception.message", "exception.stacktrace", "error.message", "error.stack"];
/** What a store or a client of HTTP puts on its errors, with the names and the values that were asked for. */
const DATA = ["detail", "hint", "where", "internalQuery", "query", "sql", "sqlMessage", "bindings", "parameters", "params", "config", "request", "response", "meta", "errors", "data", "body"];

/** What a store, or the system, says of where and why. Any other field may hold what was asked, or a value that somebody gave. */
const BESIDE = ["severity", "routine", "position", "file", "line", "length", "schema", "table", "column", "constraint", "dataType", "errno", "syscall", "sqlState"];
export function besideWords(error: unknown): Record<string, unknown> | undefined {
  if (!(error instanceof Error)) return undefined;
  const plain = Object.entries(error).filter(([name, value]) => BESIDE.includes(name) && ["string", "number"].includes(typeof value) && value !== "");
  return plain.length ? Object.fromEntries(plain) : undefined;
}

export const openTelemetry = () => (globalThis as { [key: symbol]: unknown })[Symbol.for("opentelemetry.js.api.1")] as Global | undefined;
/** Before 1.10 of its API, OpenTelemetry kept the logs in a place of their own. */
function loggers() {
  const older = (globalThis as { [key: symbol]: unknown })[Symbol.for("io.opentelemetry.js.api.logs")] as ((version: number) => Provider) | undefined;
  const provider = openTelemetry()?.logs ?? older?.(1);
  return provider?.getDelegate?.() ?? provider;
}

/** Requests with a line that waits. */
const waiting = new Set<Request>();
export function sendLines(request?: Request) {
  for (const one of request ? [request] : waiting) {
    waiting.delete(one);
    for (const send of one.lines.splice(0)) send();
  }
}

const isError = (value: unknown): value is object => value instanceof Error || (typeof value === "object" && value !== null && "message" in value && "stack" in value);

/** The errors in a line, as the logger of the app gives them: as they are, or copied. */
function carried({ body, attributes = {}, exception }: Line, statusOf: (error: unknown) => unknown) {
  const read = (error: object, key?: string): Carried => {
    const { status, statusCode } = error as { status?: unknown; statusCode?: unknown };
    return { key, kind: kindOf(error), status: statusOf(error) ?? status ?? statusCode, words: wordsOf(error) };
  };
  const found = Object.entries(attributes).flatMap(([key, value]) => (isError(value) ? [read(value, key)] : []));
  if (typeof exception === "object" && exception !== null) found.push(read(exception));
  const said = attributes["exception.message"] ?? attributes["error.message"] ?? (typeof attributes.stack === "string" ? (attributes.message ?? body) : undefined);
  if (typeof said === "string") found.push({ ...read({ ...attributes, message: said, type: attributes["exception.type"] ?? attributes.type }), isSpread: true });
  return found;
}

const isSame = (one: string, other: string) => one === other || one.startsWith(`${other}: `);
const isAmong = (words: readonly string[], known: Iterable<string>) => [...known].some((one) => words.some((word) => isSame(word, one)));

/** Whether the words of this error are between the app and its caller, as far as the answer is known. */
function isBetweenThem({ status, words }: Carried, { isRefused, isBroken, last, refusals }: Request) {
  const isAnswer = isAmong(words, last);
  return isRefusal(status) || isAmong(words, refusals.keys()) ? !(isBroken && isAnswer) : isRefused && isAnswer;
}

function without(line: Line, hidden: readonly Carried[]): Line {
  const attributes = { ...line.attributes };
  const words = hidden.flatMap((one) => one.words);
  for (const { key, kind, status } of hidden) if (key !== undefined) attributes[key] = { type: kind, ...(status !== undefined && { status }) };
  for (const key of hidden.some(({ isSpread }) => isSpread) ? [...PARTS, ...DATA] : PARTS) delete attributes[key];
  for (const [key, value] of Object.entries(attributes)) if (typeof value === "string" && words.some((word) => value.includes(word))) delete attributes[key];
  const [{ kind, status }] = hidden as [Carried];
  return { ...line, attributes, exception: line.exception === undefined ? undefined : { name: kind }, body: [kind, status].filter(Boolean).join(" ") };
}

/** Where nothing follows the requests, the event of one is all that says when it is over and what it answered. */
const ofEvents = notes<object, Request>("request");
export function requestAround(context = openTelemetry()?.context?.active()): Request | undefined {
  const followed = requestOf(context);
  if (followed) return followed;
  const log = openLog();
  if (!log || !isRequest(log)) return undefined;
  const known = ofEvents.get(log);
  if (known) return known;
  const mine = newRequest();
  ofEvents.set(log, mine);
  whenClosed(log, (status) => {
    mine.isOver = true;
    mine.isRefused = isRefusal(status);
    mine.isBroken = Number(status) >= 500;
    sendLines(mine);
  });
  return mine;
}
/** For the adapter of a framework, which is given the error itself: a logger may write its words alone. */
export function noteRefusal(error: unknown, status: unknown): void {
  const { message } = (error ?? {}) as { message?: unknown };
  const request = isRefusal(status) && typeof message === "string" && message ? requestAround() : undefined;
  if (request && request.refusals.size < MOST) request.refusals.set(message as string, kindOf(error as object));
}

/** True once the line is taken: it leaves now, or with the answer. */
export function take(line: Line, send: (line: Line) => void, statusOf: (error: unknown) => unknown, request = requestOf(line.context ?? openTelemetry()?.context?.active()), isPrint = false) {
  const context = line.context ?? openTelemetry()?.context?.active();
  if (!request) return false;
  const found = carried(line, statusOf);
  const { body } = line;
  // What is printed has them among when it was, how bad it is and whose it is.
  const words = typeof body !== "string" ? undefined : request.refusals.has(body) ? body : isPrint ? [...request.refusals.keys()].find((one) => body.includes(one)) : undefined;
  const kind = words === undefined ? undefined : request.refusals.get(words);
  if (!found.length && kind !== undefined) found.push({ kind, words: [words!] });
  if (!found.length) return false;
  if (!request.isOver && found[0]!.words.length && kind === undefined) request.last = found[0]!.words;
  const now = Date.now();
  const kept = { ...line, context, timestamp: line.timestamp ?? now, observedTimestamp: line.observedTimestamp ?? now };
  const leave = () => {
    const hidden = found.filter((one) => isBetweenThem(one, request));
    send(hidden.length ? without(kept, hidden) : kept);
  };
  if (request.isOver || request.lines.length >= MOST) leave();
  else {
    request.lines.push(() => void quietly(leave));
    if (!waiting.has(request)) setTimeout(() => sendLines(request), LONGEST).unref?.();
    waiting.add(request);
  }
  return true;
}

/** Set by an app that has its own config of OpenTelemetry. */
const OF_A_LOGGER = /instrumentation-(?:pino|winston|bunyan)$|winston-transport$/;
type Scope = { name?: string };
/** It has had two names. */
const scopeOf = (logger: object) => ((logger as { _instrumentationScope?: Scope })._instrumentationScope ?? (logger as { instrumentationScope?: Scope }).instrumentationScope)?.name;
const followed = new WeakSet<object>();
let last: unknown;
/** All loggers have one class, so this is done once for each provider that is there. `sent`: told what the logger of the app says there, just before it leaves. */
export function followLines(statusOf: (error: unknown) => unknown, provider = loggers(), sent?: (message: unknown) => void) {
  if (!provider || provider === last) return;
  last = provider;
  const logger = provider.getLogger?.("vigie");
  const type = logger && (Object.getPrototypeOf(logger) as Logger);
  if (!type || followed.has(type) || !Object.hasOwn(type, "emit")) return;
  followed.add(type);
  const { emit } = type;
  type.emit = function (line) {
    if (sent && OF_A_LOGGER.test(String(scopeOf(this)))) quietly(() => sent(line.body));
    if (!quietly(() => take(line, (one) => emit.call(this, one), statusOf))) emit.call(this, line);
  };
}
