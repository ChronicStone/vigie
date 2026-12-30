/**
 * evlog says one event for a request, with all that the app put in it on the way. Vigie has an event for that request too, and
 * counts by it: so what the app said goes there, where a customer, a flow or a filter finds it, as with `set` of the SDK. Any
 * other event of evlog is a line. What evlog leaves out is a line less, and never a request less.
 *
 * It says its events on a channel of Node once the app asks for that, and prints them, and gives them to its drains. Whichever
 * of these is there is enough, and the same event is taken once.
 */
import { builtin } from "./builtin.ts";
import { hears, type Kept, moment, type Moment, printed, takeBack } from "./lines.ts";
import { notes } from "./notes.ts";
import { sayOnIt } from "./on-request.ts";
import { written } from "./written.ts";
import { quietly } from "./quietly.ts";
import { beforeEnd, type Log, openLog } from "./recorder.ts";
import { HTTP, isRefusal } from "./requests.ts";
import { ambient } from "./runtime.ts";
import { isOver, isRequest } from "./work.ts";

type Fields = Record<string, unknown>;
const isFields = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);
const pathOf = (value: unknown) => (typeof value === "string" ? value.replace(/[?#].*$/, "").replace(/(?<=.)\/+$/, "") : undefined);

/** The request that this code is in, as far as it is known who asks for what. */
function requestHere(around: Moment["around"]): { method?: unknown; path?: string } | undefined {
  const log = openLog();
  if (log && isRequest(log)) {
    const { method, path } = log.getContext();
    return { method, path: pathOf(path) };
  }
  if (log) return undefined;
  const { span } = (around?.getValue(HTTP) ?? {}) as { span?: { attributes?: Fields } };
  if (span) return { method: span.attributes?.["http.request.method"] ?? span.attributes?.["http.method"], path: pathOf(span.attributes?.["url.path"] ?? span.attributes?.["http.target"]) };
  // `@vigiejs/web` may hold it. Whether it does is known when something is kept with it.
  return (ambient() as { run?: unknown }).run ? undefined : {};
}
const isMeasured = ({ duration, durationMs }: Fields) => typeof durationMs === "number" && typeof duration === "string";
/** The one event of a request. A call that the app made has the same words, and another address, and work that it left behind says whose it was. */
function isOf(event: Fields, request: { method?: unknown; path?: string }): boolean {
  if (typeof event.method !== "string" || typeof event.path !== "string" || "_parentRequestId" in event || !("status" in event || isMeasured(event))) return false;
  if (!request.path) return typeof event.requestId === "string";
  return request.path === pathOf(event.path) && (typeof request.method !== "string" || request.method.toUpperCase() === event.method.toUpperCase());
}
/** Said by Vigie of the request or of the run already, or of the process. Its `operation` is a name that the app chose, and is better than ours. */
const KNOWN = ["timestamp", "level", "service", "environment", "version", "commitHash", "method", "path", "status", "duration", "durationMs", "requestId", "message", "traceId", "spanId", "requestLogs", "error"];
/** Of an error that says why it happened, and what to do. Vigie may never see that error: the app answered it by itself. */
const TOLD = ["why", "fix", "link"];
const firstFrame = (stack: unknown) => /^\s*at (.+)$/m.exec(String(stack))?.[1];
/** evlog takes its own lines out of where it was. */
const isFrom = (stack: unknown, other: unknown) => String(stack).includes(firstFrame(other) ?? "") || String(other).includes(firstFrame(stack) ?? "");
const isSame = (error: unknown, other: unknown) => isFields(error) && isFields(other) && error.name === other.name && error.message === other.message && (!error.stack || !other.stack || isFrom(error.stack, other.stack));

/** What it says on the event of the request that it is of. False: that one has left, or this is in none. */
function saidOfRequest(event: Fields, when: Moment): boolean {
  const { status, error } = event;
  const fields = aboutIt(event);
  // Of a request that broke. What a refusal says is between the app and its caller.
  const told = isFields(error) && Number(status) >= 500 ? Object.fromEntries(TOLD.flatMap((name) => (error[name] === undefined ? [] : [[name, error[name]]]))) : {};
  if (Object.keys(told).length) fields.error = told;
  // One that the app noted, and answered all the same, is of the request as what else it says. On a step alone, no problem would know of it.
  const isNoted = isFields(error) && !(Number(status) >= 400);
  const isOnIt = isNoted && openLog() !== undefined;
  if (isOnIt) fields.error = error;
  // A refusal is no failure of the app.
  if (!sayOnIt(fields, isFields(error) && isRefusal(status) ? undefined : event.level)) return false;
  // An answer from 400 on says the error itself.
  if (isNoted && !isOnIt) broke(event, when);
  return true;
}
const aboutIt = (event: Fields): Fields => Object.fromEntries(Object.entries(event).filter(([name]) => !KNOWN.includes(name)));
const broke = ({ level, error }: Fields, when: Moment) => line({ level, error, ...(typeof (error as Fields).message === "string" && { message: (error as Fields).message }) }, when);

/** The last event that ended in each run. Work inside a run may have an event of its own, and only the end of the run says which was the one of the run. */
const inHand = notes<Log, { event: Fields; when: Moment }>("inHand", { isCopied: true });
function holdFor(log: Log, event: Fields, when: Moment) {
  const before = inHand.get(log);
  inHand.set(log, { event, when });
  if (!before) return beforeEnd(log, (thrown) => endOf(log, thrown));
  // One failure is said once, by the last that it went through.
  const { error, ...rest } = before.event;
  whole(isSame(error, event.error) ? rest : before.event, before.when);
}
function endOf(log: Log, thrown: unknown) {
  const { event, when } = inHand.get(log)!;
  inHand.delete(log);
  const { error } = event;
  const fields = aboutIt(event);
  // By these a page finds the run, and a clock tells its ticks apart: a queue may give the logger another id of it.
  if (isFields(fields.task) && isFields(log.getContext().task)) fields.task = Object.fromEntries(Object.entries(fields.task).filter(([name]) => !FOLLOWED.includes(name)));
  // One that the app caught and noted is of the run. When the run broke with another, there are two.
  const isNoted = isFields(error) && !(thrown instanceof Error);
  if (isNoted) fields.error = error;
  sayOnIt(fields, event.outcome === "denied" ? undefined : event.level, log);
  if (thrown instanceof Error && isFields(error) && !isSame(error, { name: thrown.name, message: thrown.message, stack: thrown.stack })) broke(event, when);
}
const FOLLOWED = ["id", "kind", "key", "queue", "attempt", "run"];

const line = (fields: Fields, when: Moment, text = written(fields)) => printed({ text, size: text.length, isOfNow: true, isEvent: true }, when);
/** What a person reads of one that has no words. */
function summaryOf({ message, operation, method, path, status, action, ...more }: Fields): Fields {
  if (typeof message === "string" && message) return {};
  if (typeof operation === "string" && operation) return { message: operation };
  if (typeof method === "string" && typeof path === "string") return { message: `${method} ${path}${status === undefined ? "" : ` (${String(status)})`}` };
  if (typeof action === "string" && action) return { message: action };
  return { message: Object.entries(more).flatMap(([name, value]) => (KNOWN.includes(name) || value === undefined ? [] : [`${name}=${typeof value === "string" ? value : written(value as Fields)}`])).join(" ").slice(0, 300) || "event" };
}

/** What was said on the way, each at its own time. */
function onTheWay({ requestLogs }: Fields, when: Moment) {
  if (Array.isArray(requestLogs)) for (const one of requestLogs) if (isFields(one)) line({ level: one.level, message: one.message }, { ...when, at: Date.parse(String(one.timestamp)) || when.at });
}
function take(event: Fields, when: Moment): Kept | undefined {
  onTheWay(event, when);
  const request = requestHere(when.around);
  if (request) return isOf(event, request) && saidOfRequest(event, when) ? undefined : whole(event, when);
  const log = openLog();
  if (!log || isOver(log) || !isMeasured(event) || "method" in event || "_parentRequestId" in event) return whole(event, when);
  holdFor(log, event, when);
  return undefined;
}
/** One that is of nothing that Vigie follows. Where it runs is said of the process. */
function whole({ requestLogs: _, environment: __, ...event }: Fields, when: Moment) {
  const { status, error } = event;
  // Of a refusal, its kind and none of its words.
  const refused = isFields(error) && isRefusal(status) ? { error: { type: error.name ?? error.type, code: error.code } } : {};
  return line({ ...event, ...refused, ...summaryOf(event) }, when);
}

// ── The same event, printed and said ────────────────────────────────────────────────────────────────────────────────

type Shown = { text: string; at: number; kept?: Kept };
/** What it printed lately, which it may say as well, and what was taken. Of the process: what starts it and the app may each have a copy of this file. */
const heard = ((globalThis as unknown as Record<symbol, { shown: Shown[]; taken: WeakSet<object>; isAsked?: true; isLogger?: true }>)[Symbol.for("vigie@1.evlog")] ??= { shown: [], taken: new WeakSet() });
const { shown, taken } = heard;
const MOST_SHOWN = 1_000;
const LATELY = 30_000;

/** The app has it, and it tells the terminal of each request and each run in its own way. */
export const isLogger = () => heard.isLogger === true;
/** True while it prints: it says so itself. */
export const isPrinting = () => (globalThis as { __evlogOwnOutput?: boolean }).__evlogOwnOutput === true;
/** What it printed. `otherwise`: as any other print, when it is no event of a request. */
export function hasPrinted(text: string, when: Moment, otherwise: () => Kept | undefined): void {
  const event = text.startsWith("{") && text.includes('"timestamp":"') ? (quietly(() => JSON.parse(text) as Fields) ?? {}) : undefined;
  if (shown.length >= MOST_SHOWN) shown.splice(0, MOST_SHOWN / 2);
  shown.push({ text, at: when.at, kept: event ? take(event, when) : otherwise() });
}
/** Whether its print is all that there is to have of it. If not, what is said is better, and the print is taken back. */
function isShown({ timestamp }: Fields): boolean {
  const now = Date.now();
  while (shown[0] && now - shown[0].at > LATELY) shown.shift();
  if (typeof timestamp !== "string") return false;
  for (let at = shown.length - 1; at >= 0; at--) {
    // For a person it writes the hour alone.
    const { text, kept } = shown[at]!;
    if (!text.includes(timestamp) && !text.includes(timestamp.slice(11, 23))) continue;
    shown.splice(at, 1);
    return text.startsWith("{") || !kept || !takeBack(kept);
  }
  return false;
}
/** `isTogether`: with others, later, so where this code is says nothing of whose it is. */
export function hasSaid(event: Fields, isTogether = false): void {
  if (!hears() || taken.has(event)) return;
  taken.add(event);
  if (isShown(event)) return;
  const when = moment();
  const at = Date.parse(String(event.timestamp)) || when.at;
  if (isTogether) whole(event, { ...when, at, trace: undefined, span: undefined });
  else take(event, { ...when, at });
}

type Diagnostics = { enableDiagnosticsChannel?: () => unknown };
/** One that the app gives, or that is among its packages. */
export const speaks = (given: unknown): boolean => {
  const { enableDiagnosticsChannel: enable } = { ...(given as { default?: Diagnostics })?.default, ...(given as Diagnostics) };
  if (typeof enable !== "function") return false;
  quietly(enable as () => void);
  heard.isLogger = true;
  return true;
};
/**
 * On this channel each of its events is heard. It speaks there once somebody asks it to, which any app may do itself, and a
 * moment after: asked as the app starts, also when nothing leaves it, for the first request of a test comes at once.
 */
export function hearEvlog(): void {
  if (heard.isAsked) return;
  heard.isAsked = true;
  builtin("node:diagnostics_channel")?.subscribe("evlog.event", (said) => quietly(() => {
    const { event } = (said ?? {}) as { event?: unknown };
    if (isFields(event)) hasSaid(event);
  }));
  void quietly(findEvlog);
}
function findEvlog(): Promise<void> | undefined {
  let path: string;
  let require: NodeJS.Require;
  try {
    const here = `${process.cwd()}/package.json`;
    const { dependencies = {} } = JSON.parse(builtin("node:fs")!.readFileSync(here, "utf8")) as { dependencies?: Fields };
    if (!Object.hasOwn(dependencies, "evlog")) return undefined;
    require = builtin("node:module")!.createRequire(here);
    path = require.resolve("evlog/diagnostics");
  } catch {
    // It is not installed, or from before it had one. What it prints is heard.
    return undefined;
  }
  // Before the first event, where a module can be read at once without a word about it.
  if (process.versions.bun || Number.parseInt(process.versions.node) >= 24) {
    try {
      if (speaks(require(path))) return undefined;
    } catch {}
  }
  const at = builtin("node:url")!.pathToFileURL(path).href;
  // Under a name that no bundler looks for.
  return import(/* @vite-ignore */ /* webpackIgnore: true */ at).then(speaks, () => {}) as Promise<void>;
}
