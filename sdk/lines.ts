/**
 * The lines that an app writes with its own logger. `loggers.ts` hears them; here each one gets the request or the run it was
 * written in, and waits. It waits as the text that was printed, and is read as it leaves, a thousand at a time: that is when a
 * line costs something, and the app is not waiting for it.
 *
 * What everything else that leaves is held to, a line is too: the secrets in it, the paths to leave out, and what a refusal
 * said to its caller, in `refused-lines.ts`.
 */
import { builtin } from "./builtin.ts";
import { ITS_ERROR } from "./copied.ts";
import { drain } from "./drain.ts";
import { stacksInOwnFiles } from "./files.ts";
import { maskLine } from "./masks.ts";
import { LAST, newest } from "./last-words.ts";
import { place } from "./options.ts";
import { listed } from "./parts.ts";
import { headOf, isFields, plain, type Printed, readAlone, readPrinted } from "./printed.ts";
import { levelIn, pairsOf, type Shape, shapeOf, wordsIn } from "./shapes.ts";
import { quietly } from "./quietly.ts";
import { type Line, openTelemetry, requestAround, sendLines, take } from "./refused-lines.ts";
import { sayOnIt } from "./on-request.ts";
import { type Around, type Request } from "./requests.ts";
import { ambient, say, store, type Wire, within } from "./runtime.ts";

type Fields = Record<string, unknown>;
/** Where and when it was written. */
export type Moment = { at: number; trace?: string; span?: string; around?: Around; request?: Request };
/** As a logger gives it. */
export type Written = {
  /** What each place that printed it got of it. */
  printed: Printed[];
  /** What this logger calls it: `warn`, `http`, or 35 with the name of it. */
  level: string | number;
  label?: string;
  /** As the app gave it, to know it again: it may hold what is not printed, and does not leave. */
  given?: unknown;
  /** What was printed, where the line has it in no field. */
  message?: string;
  /** Of the logger, or of the class. Where the logger says it in the line, the name of that field. */
  name?: string;
  names?: readonly string[];
  /** The field that is the message, and the one that is the error. */
  messageKey?: string;
  errorKey?: string;
  /** It carries an error. */
  isBroken: boolean;
};
/** What nobody here knows the logger of, as it left the process. */
export type Print = {
  /** Empty: it was too long to be kept. */
  text: string;
  size: number;
  /** How many came at once: some may be of another request than the one that was there. */
  isOneOf?: number;
  /** Of `console`, what was called: `warn`. */
  level?: string;
  isOfConsole?: boolean;
  /** Its fields, and its error under `ITS_ERROR`, as JSON, and what it says without them. */
  given?: string;
  words?: string;
  /** It was said here and now, whatever time it has. */
  isOfNow?: boolean;
  /** An event that the app named, by its `operation`. */
  isEvent?: boolean;
  /** The app gave it as a line, whatever it lacks. */
  isLine?: boolean;
  /** A logger may have given it already: its error, if it is one, is counted there. */
  isUnsure?: boolean;
};
type Read = Line & { level: string; name?: string; /** A stack may be in it. */ isStacked: boolean };
export type Kept = Omit<Moment, "around"> & { size: number; written?: Written; print?: Print; line?: Read; /** By OpenTelemetry, from the config of the app. */ isSent?: boolean; hasLeft?: boolean };
type Place = { waiting: Kept[]; size: number; lost: number; /** Something here sends them. */ isOpen?: boolean; wake?: () => void; /** Sends them now. */ now?: () => unknown; /** What OpenTelemetry has just sent of itself, and the last line that was heard. */ sent?: string; last?: { kept: Kept; message: unknown }; /** How many are saying what Vigie has. */ unheard?: number; /** A test that listens. */ heard?: (one: Kept) => void };
const lines = (): Place => ((globalThis as unknown as Record<symbol, Place>)[Symbol.for("vigie@1.lines")] ??= { waiting: [], size: 0, lost: 0 });

/** Of an app that writes faster than its lines leave, or while Vigie is away. */
const MOST = 10_000;
const MOST_TEXT = 20_000_000;
/** The first ones go together: one at a time would move all the others each time. */
const GIVEN_UP = 1_000;
/** Of either, what no longer waits for its turn. */
const isHalf = ({ waiting, size }: Place) => waiting.length >= MOST / 2 || size >= MOST_TEXT / 2;
const LONGEST = 1_000_000;

export const isHeard = () => lines().isOpen === true && place().settled.logs;
export const openLines = () => void (lines().isOpen = true);

/** On the context of a request that OpenTelemetry leaves out. */
export const SUPPRESSED = Symbol.for("OpenTelemetry SDK Context Key SUPPRESS_TRACING");
/** Around a request that is left out, by whoever leaves it out. */
export const hushed = <T>(work: () => T): T => within({ hush: true } as never, work);
const isHushed = (around: Around | undefined, trace?: string) => (store?.getStore() as { hush?: boolean } | undefined)?.hush === true || (!trace && around?.getValue(SUPPRESSED) === true);

export function moment(): Moment {
  const { trace, span } = ambient();
  const around = openTelemetry()?.context?.active();
  return { at: Date.now(), trace, span, around, request: requestAround(around) };
}

function push(one: Kept) {
  if (one.isSent) return;
  const all = lines();
  all.heard?.(one);
  const was = isHalf(all);
  all.waiting.push(one);
  all.size += one.size;
  if (all.waiting.length > MOST || all.size > MOST_TEXT) {
    for (const { size } of all.waiting.splice(0, GIVEN_UP)) {
      all.size -= size;
      all.lost++;
    }
  }
  // Once, as it gets there: a Vigie that is away is asked again at its own pace.
  if (!was && isHalf(all)) all.now?.();
  else all.wake?.();
}

/**
 * Around what Vigie has already: an event that it prints itself, or that the logger of the app is ending. Whoever hears what
 * the app says has nothing to send of it. For work that is over when it gives back, as a promise is not.
 */
export function unheard<T>(work: () => T): T {
  const all = lines();
  all.unheard = (all.unheard ?? 0) + 1;
  try {
    return work();
  } finally {
    all.unheard--;
  }
}
export const isUnheard = () => Boolean(lines().unheard);
/** Whether what is said now is for Vigie. */
export const hears = () => isHeard() && !isUnheard();

function sizeOf(printed: readonly Printed[]): number {
  let size = 0;
  for (const { text, shown } of printed) size += text.length + (shown === undefined ? 0 : shown.length);
  return size;
}
/** What a line keeps while it waits: its context holds the whole request, and a Vigie that is away would hold all of them. */
const placed = ({ around: _, ...when }: Moment) => when;
/** A line that the app has just printed. */
export function wrote(written: Written, when = moment()): Kept | undefined {
  if (!hears()) return undefined;
  return quietly(() => {
    place().hearOwn?.();
    const all = lines();
    const { sent } = all;
    all.sent = all.last = undefined;
    if (isHushed(when.around, when.trace) || (sent !== undefined && sent === written.given)) return undefined;
    const kept: Kept = { ...placed(when), size: sizeOf(written.printed), written };
    all.last = { kept, message: written.given };
    // Whether an error is a refusal is asked while it is the last of its request.
    if (written.isBroken && when.request) kept.line = settled(kept);
    if (when.trace && written.printed[0]?.text.includes('"responseTime":') && saysTheEnd(kept)) return undefined;
    if (kept.written || kept.line) push(kept);
    return kept;
  });
}
/** What was printed, by whoever it was. */
export function printed(print: Print, when: Moment): Kept | undefined {
  if (!hears() || isHushed(when.around, when.trace)) return undefined;
  const kept: Kept = { ...placed(when), size: print.size > LONGEST ? 0 : print.size, print };
  if (when.request && /stack|\n\s+at /.test(print.given ?? print.text)) kept.line = settled(kept);
  if (kept.print || kept.line) push(kept);
  return kept;
}
/** It is said better elsewhere. False: it has left. */
export function takeBack(kept: Kept): boolean {
  if (kept.hasLeft) return false;
  // It may wait for the answer of its request, elsewhere.
  kept.isSent = true;
  const all = lines();
  const at = all.waiting.lastIndexOf(kept);
  if (at < 0) return true;
  all.waiting.splice(at, 1);
  all.size -= kept.size;
  return true;
}

/** The lines that a logger has given and that it prints as they are, next or soon: how many times each. */
const given = { all: new Map<string, number>(), size: 0 };
const MOST_GIVEN = 4_000_000;
export function willPrint(print: string, times = 1): void {
  const text = print.trimEnd();
  given.all.set(text, (given.all.get(text) ?? 0) + times);
  given.size += text.length * times;
  if (given.all.size <= MOST && given.size <= MOST_GIVEN) return;
  // Many together: to find the first one again costs more each time.
  let left = GIVEN_UP;
  for (const [first, count] of given.all) {
    if (left-- <= 0 && given.size <= MOST_GIVEN / 2) break;
    given.all.delete(first);
    given.size -= first.length * count;
  }
}

/** One that it gave to something of its own, which may print it here in another form, or nowhere. */
export type Shaped = { text: string; words?: string; isBroken: boolean; at: number; /** That is at work: what it prints now, and that says this, is this. */ isNow?: boolean; kept?: Kept };
const shaped: Shaped[] = [];
const MOST_SHAPED = 200;
const SOON = 2_000;
export function mayPrint(one: Shaped): void {
  shaped.push(one);
  if (shaped.length > MOST_SHAPED) shaped.shift();
}
const HOUR = 3_600_000;
/** The minutes, the seconds and the milliseconds in a print, for the hour is that of a place. */
function timeInPrint(text: string): number | undefined {
  const [, minutes, seconds, ms, count] = /(?<!\d)\d\d:(\d\d):(\d\d)[.,](\d{3})|\b(1\d{12})\b/.exec(text) ?? [];
  return count ? Number(count) % HOUR : minutes === undefined ? undefined : (Number(minutes) * 60 + Number(seconds)) * 1_000 + Number(ms);
}
/** A logger reads the clock just before it gives its line. */
const isThen = (time: number | undefined, at: number) => time !== undefined && [0, 1, 2].some((ms) => (at - ms) % HOUR === time);
/** Its words, or where its error was. */
function saysIt(text: string, { text: own, words, isBroken }: Shaped): boolean {
  if (words && text.length > words.length && text.includes(words)) return true;
  const [, where] = (isBroken && /\\n\s+at (.+?)(?:\\n|")/.exec(own)) || [];
  return where !== undefined && text.includes(where);
}
/**
 * Whether a logger has given it already. Only two hearings of one call are one line: the same text, or the same words printed
 * by what the logger gave them to, or at the time that it has. `unsure`: the same words soon after, and nothing more. It is a
 * line, for one that is lost is worse than one that is there twice, and no second error.
 */
export function isGiven(print: string): boolean | "unsure" {
  if (!given.all.size && !shaped.length) return false;
  const text = print.trimEnd();
  const count = given.all.get(text);
  if (count) {
    given.size -= text.length;
    if (count > 1) given.all.set(text, count - 1);
    else given.all.delete(text);
    return true;
  }
  if (!shaped.length) return false;
  const since = Date.now() - SOON;
  while (shaped[0] && shaped[0].at < since) shaped.shift();
  const shown = plain(text);
  const time = timeInPrint(shown);
  // What the app takes out as it prints is not for us either.
  const isRecord = shown.startsWith("{") && shown.endsWith("}");
  const changed = isRecord ? shaped.find((one) => one.isNow && isThen(time, one.at)) : undefined;
  changed?.kept?.written?.printed.push({ text: shown });
  const those = changed ? [changed] : shaped.filter((one) => saysIt(shown, one));
  if (!those.length) return false;
  const same = those.find((one) => one.isNow || isThen(time, one.at));
  const found = same ?? those.find(({ isBroken }) => isBroken);
  if (!found) return false;
  shaped.splice(shaped.indexOf(found), 1);
  return same ? true : "unsure";
}

/**
 * An app that says in its own config how OpenTelemetry sends may have there what sends the lines of its logger. Then it has
 * left, and is not sent twice: this is said after pino has given it, and before bunyan has.
 */
export function sentAlready(message: unknown): void {
  const all = lines();
  const { last } = all;
  all.last = undefined;
  if (!last || last.message !== message) return void (all.sent = typeof message === "string" ? message : undefined);
  last.kept.isSent = true;
  if (all.waiting.at(-1) !== last.kept) return;
  all.waiting.pop();
  all.size -= last.kept.size;
}

const textOf = (value: unknown) => (typeof value === "string" ? value : value === undefined || value === null ? "" : typeof value === "object" ? JSON.stringify(value) : String(value));

const LEVELS = new Map(Object.entries({ trace: "trace", silly: "trace", input: "trace", debug: "debug", verbose: "debug", http: "debug", prompt: "debug", data: "debug", help: "debug", info: "info", log: "info", notice: "info", warn: "warn", warning: "warn", error: "error", err: "error", fatal: "fatal", crit: "fatal", critical: "fatal", alert: "fatal", emerg: "fatal", emergency: "fatal", trc: "trace", dbg: "debug", inf: "info", wrn: "warn", ftl: "fatal" }));
/** pino and bunyan count in tens, and an app may have some between them. */
const levelOf = (level: string | number) => (typeof level === "string" ? (LEVELS.get(level.toLowerCase()) ?? "info") : level >= 60 ? "fatal" : level >= 50 ? "error" : level >= 40 ? "warn" : level >= 30 ? "info" : level >= 20 ? "debug" : "trace");

/** What a logger writes of itself in each line, and what is said beside the line here. */
const OF_THE_LOGGER = ["level", "time", "timestamp", "pid", "hostname", "v", "trace_id", "span_id", "trace_flags"];
/** `__proto__`: of the object, and no field of it. */
const LEFT_OUT = new Set([...OF_THE_LOGGER, "__proto__"]);
/** These say to Vigie what a line is, whose and when. A line of a logger is a line, whatever its fields are called. */
const SAID = new Set(["ts", "@timestamp", "severity", "message", "msg", "body", "service", "service.name", "environment", "env", "deployment.environment.name", "version", "release", "service.version", "service.instance.id", "traceId", "spanId", "parent_id", "span", "kind", "method", "operation", "task.kind", "vigie.is", "logger"]);

const isRequest = (value: unknown): value is Fields => isFields(value) && typeof value.method === "string" && typeof value.url === "string" && ("headers" in value || "remoteAddress" in value);
const isAnswer = (name: string, value: unknown): value is Fields => isFields(value) && typeof value.statusCode === "number" && ("headers" in value || name === "res");
/** pino-http makes this one up for an answer of 500, when nobody gave it the error. */
const MADE_UP = /^failed with status code \d+$/;

/**
 * Some loggers write the request on each line, its cookies too, and a line of their own when it starts and when it is over.
 * Its event says all that already, so inside a request neither is sent. An error that such a line has is.
 */
function withoutRequest(fields: Fields, message: string, error: unknown, isInside: boolean): Fields | undefined {
  let asked: [string, unknown] | undefined;
  let answered: [string, unknown] | undefined;
  for (const name of Object.keys(fields)) {
    const value = fields[name];
    if (typeof value !== "object" || value === null) continue;
    if (!asked && isRequest(value)) asked = [name, value];
    if (!answered && isAnswer(name, value)) answered = [name, value];
  }
  if (!asked && !answered) return fields;
  if (isInside) {
    const isEnd = answered && typeof fields.responseTime === "number";
    const isStart = asked && message === "incoming request";
    if ((isEnd || isStart) && (!isFields(error) || MADE_UP.test(String(error.message)))) return undefined;
  }
  const rest = { ...fields };
  if (asked) delete rest[asked[0]];
  if (answered) delete rest[answered[0]];
  if (!isInside && asked) rest[asked[0]] = { method: (asked[1] as Fields).method, url: (asked[1] as Fields).url };
  if (!isInside && answered) rest[answered[0]] = { statusCode: (answered[1] as Fields).statusCode };
  return rest;
}

/** Of a request, and of nothing else: how long it took, what it is and which of them it is. */
const OF_THE_REQUEST = ["responseTime", "reqId", "req_id", "msg", "message"];
/** The line that a logger of requests writes as one is over. What the app put on it is about the request: true when that is all it had. */
function saysTheEnd({ written }: Kept): boolean {
  const { fields } = readPrinted(written!.printed, written!.messageKey ?? "message") ?? {};
  if (typeof fields?.responseTime !== "number") return false;
  const { names = [], errorKey = "err" } = written!;
  const left = [...OF_THE_LOGGER, ...OF_THE_REQUEST, ...names, errorKey];
  const own = Object.entries(fields).filter(([name, value]) => !left.includes(name) && !isRequest(value) && !isAnswer(name, value) && name !== "res");
  const isSaid = !own.length || sayOnIt(Object.fromEntries(own));
  // One that its caller left, or that broke, is a line all the same.
  return isSaid && !isFields(fields[errorKey]) && Object.entries(fields).some(([name, value]) => isAnswer(name, value));
}

/** What it says, once it is read. Undefined: it has nothing that is not said elsewhere. */
function read({ written, trace, at }: Kept): Read | undefined {
  const { printed, level, label, name, names = [], messageKey = "message", errorKey = "err", isBroken } = written!;
  const alone = readAlone(printed);
  const known = alone ? undefined : readPrinted(printed, messageKey);
  const all: Fields = alone ?? known?.fields ?? { "log.size": printed[0]!.text.length };
  const told = alone ? alone[messageKey] : known?.message;
  const said = written!.message ?? (told === undefined || told === null ? undefined : typeof told === "string" ? told : JSON.stringify(told));
  const calledBy = name === undefined ? names.find((one) => typeof all[one] === "string" && !LEFT_OUT.has(one) && !(alone && one === messageKey)) : undefined;
  // Copied once, without what is of the logger: an object that fields are taken out of is slow from then on.
  const fields: Fields = {};
  for (const one of Object.keys(all)) if (!LEFT_OUT.has(one) && one !== calledBy && !(alone && one === messageKey)) fields[one] = all[one];
  let error: unknown = isBroken ? fields[errorKey] : undefined;
  if (isBroken && !isFields(error) && typeof fields.stack === "string") {
    // winston puts the parts of an error among the fields of the line, and its words after those of the line.
    error = { message: said, ...headOf(fields.stack), ...("status" in fields && { status: fields.status }), stack: fields.stack };
    delete fields.stack;
  } else if (isFields(error)) delete fields[errorKey];
  return lineOf({ fields, said, error, level, label, name: calledBy === undefined ? name : (all[calledBy] as string), isStacked: printed.some(({ text }) => text.includes("stack")) }, { trace, at });
}
type Parts = { fields: Fields; isStacked?: boolean; isEvent?: boolean; said?: unknown; error?: unknown; level: string | number; label?: string; name?: string };
function lineOf({ fields, isStacked = true, isEvent, said, error, level, label, name }: Parts, { trace, at }: Moment): Read | undefined {
  let body = plain(textOf(said)).slice(0, LONGEST);
  const kept = withoutRequest(fields, body, error, trace !== undefined);
  if (!kept) return undefined;
  if (!body) body = isFields(error) && typeof error.message === "string" ? error.message : JSON.stringify(kept).slice(0, 300);
  const own = typeof level === "string" ? level : label;
  const attributes: Fields = own && !LEVELS.has(own.toLowerCase()) ? { "log.level": own } : {};
  for (const key of Object.keys(kept)) attributes[SAID.has(key) && !(isEvent && key === "operation") ? `log.${key}` : key] = kept[key];
  const { task } = attributes;
  if (isFields(task) && "kind" in task) {
    const { kind, ...rest } = task;
    attributes.task = { name: kind, ...rest };
  }
  return { body, attributes, exception: isFields(error) ? error : undefined, timestamp: at, level: levelOf(level), name, isStacked };
}

/** The text of a line, or the JSON or the pairs that it is. */
function shapeOfText(text: string, isLine?: boolean): Shape {
  const all = text.startsWith("{") ? parsed(text) : pairsOf(text);
  if (isFields(all)) return shapeOf(all, isLine) ?? { fields: all };
  const at = /\n\s+at \S/.exec(text)?.index;
  if (at === undefined) return { message: text, fields: {} };
  // What is said before the error is of the line: `Payment failed Error: No stock`.
  const head = /(?:^|\s)([A-Z][\w$.]*(?:Error|Exception)|Error)(?=: |\n|$)/.exec(text.slice(0, at));
  // Some print where it was under its words, and not what kind it is.
  if (!head) return { fields: {}, error: { type: "Error", message: wordsIn(text.slice(0, at)), stack: text }, message: wordsIn(text.slice(0, at)) };
  const stack = text.slice(head.index).trimStart();
  return { fields: {}, error: { type: "Error", ...headOf(stack), stack }, message: text.slice(0, head.index).trim() || headOf(stack).message };
}
const parsed = (text: string): unknown => { try { return JSON.parse(text); } catch { return undefined; } };
/** What nobody gave a name is what it shows. */
function shapeOfGiven({ text, given, words }: Print): Shape {
  const { [ITS_ERROR]: error, ...fields } = readPrinted([{ text: given!, shown: text }], "")?.fields ?? {};
  const record = words === "" && error === undefined ? shapeOf(fields) : undefined;
  if (record) return record;
  return { fields, error, message: words === undefined || !plain(text).includes(words.trim()) ? text : words || undefined };
}
/** The time of a line that waited for others, before all were printed together. Whoever asked for it is not who is there now. */
const TOGETHER = 50;
function readPrint(kept: Kept): Read | undefined {
  const { text, size, isOneOf = 1, level, isOfConsole, given, isOfNow, isEvent, isLine, isUnsure } = kept.print!;
  if (!text) return lineOf({ fields: { "log.size": size }, level: level ?? "info" }, kept);
  const shape = given ? shapeOfGiven(kept.print!) : shapeOfText(plain(text).trim(), isLine);
  const { time, fields } = shape;
  const waited = time === undefined ? 0 : kept.at - time;
  if (!isOfNow && (isOneOf > 1 || waited > TOGETHER)) kept.trace = kept.span = undefined;
  if (time !== undefined && waited > 0) kept.at = time;
  const own = level === "log" || level === "info" ? undefined : level;
  // How bad a text is stands before its words: `[ERROR] Card refused`, or `TypeError: …` with where it was.
  const row = given || Object.keys(fields).length ? (shape.message ?? "") : plain(text).trimStart();
  const said = shape.level ?? own ?? levelIn(row) ?? (shape.error && /^(?:Uncaught )?[A-Z][\w$.]*(?:Error|Exception)\b/.test(row) ? "error" : undefined) ?? level ?? "info";
  let { error, message } = shape;
  if (error === undefined && typeof fields.stack === "string") {
    error = { ...headOf(fields.stack), stack: fields.stack };
    delete fields.stack;
  }
  message = message?.trim();
  const line = lineOf({ fields, isEvent, said: message, error, level: said, name: shape.name ?? (isOfConsole && !shape.level ? "console" : undefined) }, kept);
  if (!line || !isUnsure || !["error", "fatal"].includes(line.level)) return line;
  return { ...line, level: "warn", exception: undefined, attributes: { ...line.attributes, "log.level": line.level } };
}

/** The line to send. One with an error may wait for the answer of its request, and comes back by itself. */
function settled(one: Kept): Read | undefined {
  const line = one.written ? read(one) : one.print && readPrint(one);
  const isPrint = one.print !== undefined;
  one.written = one.print = undefined;
  if (!line || !one.request) return line;
  let now: Read | undefined;
  let isNow = true;
  const send = (last: Line) => {
    const told = { ...last, context: undefined, level: line.level, name: line.name, isStacked: line.isStacked };
    if (isNow) now = told;
    else if (!one.isSent) push(Object.assign(one, { line: told }));
  };
  const isTaken = take(line, send, place().statusOf ?? (() => undefined), one.request, isPrint);
  isNow = false;
  return isTaken ? now : line;
}

function wireOf({ body, attributes, exception, level, name, isStacked }: Read, { at, trace, span }: Moment, about: Wire): Wire {
  const { type, name: kind = type, message, stack, ...more } = (exception ?? {}) as Fields;
  const said: Wire = maskLine({
    level,
    message: body,
    trace_id: trace,
    span_id: span,
    ...(name && { logger: name }),
    ...attributes,
    ...(exception !== undefined && { "exception.type": textOf(kind) || "Error", ...(message !== undefined && { "exception.message": message }), ...(stack !== undefined && { "exception.stacktrace": stack }), ...(Object.keys(more).length && { error: more }) }),
  });
  const wire: Wire = { time: at, ...about, ...said };
  for (const [other, own] of [["log.service", "service"], ["log.environment", "environment"], ["log.version", "release"]] as const) if (wire[other] !== undefined && wire[other] === wire[own]) delete wire[other];
  return isStacked ? stacksInOwnFiles(wire) : wire;
}

/** The process, as Vigie names it from what OpenTelemetry says of one: a container is its host, and is process number 1. */
function instance(): string | undefined {
  const host = builtin("node:os")?.hostname().replace(/\.local$/, "");
  const { pid } = globalThis.process ?? {};
  return host && (pid && pid !== 1 ? `${host}:${pid}` : host);
}

const failed = (error: unknown) => void quietly(() => { throw error; });
export type Lines = { send(how: Omit<Parameters<typeof drain<Kept>>[1], "write">): Promise<number | undefined>; /** The last of them that fit in so many bytes, for a process that ends now. */ last(most: number): string | undefined };
/** The lines that wait, for whoever sends what this process says. `wake`: told that there is one. `now`: told that there are many. */
export function linesOf(resource: Wire, wake: () => void, now: () => unknown = wake): Lines {
  const all = lines();
  all.wake = wake;
  all.now = now;
  const about = { service: resource["service.name"], release: resource["service.version"], environment: resource["deployment.environment.name"], "service.instance.id": instance() };
  return {
    async send(how) {
      await place().endPieces?.();
      const stopped = await drain(all.waiting, { ...how, write });
      // Written meanwhile. After an answer that stopped it, the sender says when.
      if (stopped === undefined && all.waiting.length) (isHalf(all) ? now : wake)();
      return stopped;
    },
    last(most) {
      void quietly(() => place().endPieces?.(true));
      // One with an error waits for the answer of its request, and there is none.
      for (const one of all.waiting.splice(0).slice(-LAST)) if ((one.line ??= settled(one))) all.waiting.push(one);
      sendLines();
      return newest(all.waiting, write, most);
    },
  };
  function write(those: readonly Kept[]) {
    const texts: string[] = [];
    /** Each is a text before the next one is read: a thousand that are read together are some memory. */
    const textOf = (wire: Wire) => listed([wire], failed)?.slice(1, -1) ?? "";
    for (const one of those) {
      all.size -= one.size;
      one.size = 0;
      one.hasLeft = true;
      one.line ??= settled(one);
      const text = one.line && textOf(wireOf(one.line, one, about));
      if (text) texts.push(text);
    }
    const { lost } = all;
    if (lost) {
      all.lost = 0;
      say("Some lines of the logger were left out: they came faster than they could leave, or Vigie did not answer.");
      texts.unshift(textOf({ time: those[0]!.at, ...about, level: "warn", logger: "vigie", message: `${lost} lines were left out here: they came faster than they could leave.`, "vigie.linesLost": lost }));
    }
    return texts.length ? `[${texts.join()}]` : undefined;
  }
}

/** For a test: each line as it would be sent, whether anything sends it or not. Gives what ends it. */
export function overhear(say: (read: () => { level: string; message?: string; event: Wire } | undefined) => void): () => void {
  const all = lines();
  const { isOpen: was } = all;
  const known = new WeakSet<Kept>();
  all.isOpen = true;
  all.heard = (one) => {
    if (known.has(one)) return;
    known.add(one);
    say(() => {
      if (one.isSent) return undefined;
      const line = (one.line ??= settled(one));
      return line && { level: line.level, message: line.body as string, event: wireOf(line, one, {}) };
    });
  };
  return () => {
    all.heard = undefined;
    all.isOpen = was;
    if (!was) forgetLines();
  };
}

/** What waits is not wanted after all. */
export function forgetLines(): void {
  const all = lines();
  all.waiting.length = all.size = all.lost = 0;
}
