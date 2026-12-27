/**
 * What the lines that an app logs may say of an error. A framework writes a refusal down too: Fastify with the error, Adonis
 * with its words alone. Such a line keeps its level, its time, its trace, the kind of the error and its status, and says
 * nothing else of it. Any other line leaves as it is, at once.
 *
 * Whether an error is a refusal is known with the answer, so a line that carries one waits for that, and not longer than
 * `LONGEST`. All that logs with OpenTelemetry goes through `emit`, whichever logger the app has: it is the one place.
 */
import { quietly } from "./quietly.ts";
import { type Around, isRefusal, kindOf, MOST, type Request, requestOf, wordsOf } from "./requests.ts";

type Texts = Record<string, unknown>;
type Line = { body?: unknown; attributes?: Texts; exception?: unknown; context?: Around; timestamp?: unknown; observedTimestamp?: unknown };
type Logger = { emit(line: Line): void };
type Provider = { getDelegate?(): Provider; getLogger?(name: string): Logger };
type Carried = { key?: string; /** Its parts are the fields of the line. */ isSpread?: boolean; kind: string; status?: unknown; words: string[] };
type Global = { context?: { active(): Around }; logs?: Provider };

const LONGEST = 5_000;
/** Of an error whose parts are the fields of the line itself. */
const PARTS = ["stack", "message", "cause", "exception.message", "exception.stacktrace", "error.message", "error.stack"];
/** What a store or a client of HTTP puts on its errors, with the names and the values that were asked for. */
const DATA = ["detail", "hint", "where", "internalQuery", "query", "sql", "sqlMessage", "bindings", "parameters", "params", "config", "request", "response", "meta", "errors", "data", "body"];

const openTelemetry = () => (globalThis as { [key: symbol]: unknown })[Symbol.for("opentelemetry.js.api.1")] as Global | undefined;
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

/** True once the line is taken: it leaves now, or with the answer. */
function take(line: Line, send: (line: Line) => void, statusOf: (error: unknown) => unknown) {
  const context = line.context ?? openTelemetry()?.context?.active();
  const request = requestOf(context);
  if (!request) return false;
  const found = carried(line, statusOf);
  const kind = typeof line.body === "string" ? request.refusals.get(line.body) : undefined;
  if (!found.length && kind !== undefined) found.push({ kind, words: [line.body as string] });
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

const followed = new WeakSet<object>();
let last: unknown;
/** All loggers have one class, so this is done once for each provider that is there. */
export function followLines(statusOf: (error: unknown) => unknown, provider = loggers()) {
  if (!provider || provider === last) return;
  last = provider;
  const logger = provider.getLogger?.("vigie");
  const type = logger && (Object.getPrototypeOf(logger) as Logger);
  if (!type || followed.has(type) || !Object.hasOwn(type, "emit")) return;
  followed.add(type);
  const { emit } = type;
  type.emit = function (line) {
    if (!quietly(() => take(line, (one) => emit.call(this, one), statusOf))) emit.call(this, line);
  };
}
