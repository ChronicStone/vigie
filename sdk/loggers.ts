/**
 * The loggers that an app has, heard where each of them prints. Nothing that they print changes, and a line that the app's own
 * level keeps back is never seen here.
 *
 * pino says each of its lines on a channel of Node since 9.10, which is there under Node, under Bun and in a compiled file
 * alike. The others say nothing, so what prints is wrapped, once, on the class that all loggers of the library share: it does not
 * matter whether a logger was made before or after.
 */
import { builtin } from "./builtin.ts";
import { hearExits, isOpen } from "./exits.ts";
import { mayPrint, moment, type Moment, type Shaped, unheard, willPrint, wrote } from "./lines.ts";
import { type Library } from "./modules.ts";
import { notes } from "./notes.ts";
import { place } from "./options.ts";
import { type Printed } from "./printed.ts";
import { quietly } from "./quietly.ts";
import { written } from "./written.ts";
import { hearEvlog, speaks } from "./evlog.ts";

type Called = (this: any, ...given: any[]) => any;
type Methods = Record<string | symbol, Called>;
const WRAPPED = Symbol.for("vigie.lines");
/** Two copies of this package may both come here. */
function once(prototype: object | undefined, wrap: (methods: Methods) => void): boolean {
  if (!prototype) return false;
  if (!Object.hasOwn(prototype, WRAPPED)) {
    Object.defineProperty(prototype, WRAPPED, { value: true });
    wrap(prototype as Methods);
  }
  return true;
}

const isObject = (value: unknown): value is Record<PropertyKey, unknown> => typeof value === "object" && value !== null;
// pino

type PinoInstance = { levels?: { labels?: Record<number, string> } } & Record<symbol, unknown>;
/** Its own settings, under symbols that only its module gives. Each copy of pino has others. */
type Settings = Record<"stream" | "hooks" | "messageKey" | "errorKey", symbol | undefined>;
let settings: Settings | undefined;
function settingsOf(logger: PinoInstance): Settings {
  if (settings?.stream && settings.stream in logger) return settings;
  const found = new Map<string | undefined, symbol>();
  for (let one: object | null = logger; one; one = Object.getPrototypeOf(one) as object | null) for (const each of Object.getOwnPropertySymbols(one)) if (!found.has(each.description)) found.set(each.description, each);
  return (settings = { stream: found.get("pino.stream"), hooks: found.get("pino.hooks"), messageKey: found.get("pino.messageKey"), errorKey: found.get("pino.errorKey") });
}
const ownOf = (logger: PinoInstance, name: symbol | undefined): unknown => (name === undefined ? undefined : logger[name]);
type To = { fd?: unknown; write?: Called; worker?: unknown };
type Several = { streams?: { level: number; stream: To }[]; minLevel?: unknown };
/** Where it goes, of several places that may each have a level. They are in the order of it. */
function placesOf(to: To & Several, level: number): To[] {
  return Array.isArray(to.streams) ? to.streams.filter((one) => one.level <= level).map(({ stream }) => stream) : [to];
}
/** The line that was just given to one that prints in a form of its own. */
let shapes: Shaped | undefined;
const heardPlaces = new WeakSet<object>();
/** What it prints while it is given the line is that line. */
function hearShaper(to: To) {
  const { write } = to;
  // What is in another thread prints from there.
  if (heardPlaces.has(to) || typeof write !== "function" || to.worker) return;
  heardPlaces.add(to);
  to.write = function (...given) {
    const one = shapes;
    if (one) one.isNow = true;
    try {
      return write.apply(this, given);
    } finally {
      if (one) one.isNow = false;
    }
  };
}
/** To the terminal, as it is or in a form that is made of it: that print is no other line. */
function willPrintTo(to: To & Several, level: number, one: Shaped): void {
  const places = placesOf(to, level);
  const times = places.filter(({ fd }) => fd === 1 || fd === 2).length;
  if (times) willPrint(one.text, times);
  shapes = undefined;
  const others = places.filter(({ fd }) => typeof fd !== "number");
  if (!others.length) return;
  shapes = one;
  mayPrint(one);
  for (const other of others) quietly(() => hearShaper(other));
}
const HAS_ERROR = '"stack":"';
const NONE = {};
const [OF_A_CLASS, BY_NAME] = [["context", "name"], ["name"]];
function pinoWrote(logger: PinoInstance, [, message, level]: ArrayLike<unknown> & Iterable<unknown>, printed: unknown) {
  if (typeof printed !== "string" || typeof level !== "number") return;
  // Several places to print to may each have a level.
  const own = settingsOf(logger);
  const to = ownOf(logger, own.stream) as { streams?: unknown; minLevel?: unknown } | undefined;
  if (to?.streams && typeof to.minLevel === "number" && level < to.minLevel) return;
  const { streamWrite } = (ownOf(logger, own.hooks) ?? NONE) as { streamWrite?: (text: string) => string };
  const text = streamWrite ? streamWrite(printed) : printed;
  const isBroken = text.includes(HAS_ERROR);
  const one: Shaped | undefined = isOpen() ? { text, words: typeof message === "string" ? message : undefined, isBroken, at: Date.now() } : undefined;
  if (one) quietly(() => willPrintTo((to ?? NONE) as To, level, one));
  const kept = wrote({
    // Its message too may have been taken out: `redact` and a serializer have it like any other field.
    printed: [{ text }],
    level,
    label: logger.levels?.labels?.[level],
    given: message,
    names: place().hasClasses ? OF_A_CLASS : BY_NAME,
    messageKey: (ownOf(logger, own.messageKey) as string | undefined) ?? "msg",
    errorKey: (ownOf(logger, own.errorKey) as string | undefined) ?? "err",
    isBroken,
  });
  if (one) one.kept = kept;
}
const SAYS_ITSELF = [9, 10];
function hearPino(given: object): boolean {
  const pino = ownIn(given, "symbols") as (((options: object, to: object) => object) & { version?: string; symbols?: { asJsonSym?: symbol } }) | undefined;
  const asJson = pino?.symbols?.asJsonSym;
  if (!pino || !asJson) return false;
  const [major = 0, minor = 0] = (pino.version ?? "").split(".").map(Number);
  if (major > SAYS_ITSELF[0]! || (major === SAYS_ITSELF[0] && minor >= SAYS_ITSELF[1]!)) return true;
  let methods: object | null = pino({ enabled: false }, { write() {} });
  while (methods && !Object.hasOwn(methods, asJson)) methods = Object.getPrototypeOf(methods) as object | null;
  return once(methods ?? undefined, (own) => {
    const print = own[asJson]!;
    own[asJson] = function (...line) {
      const text: unknown = print.apply(this, line);
      quietly(() => pinoWrote(this, line, text));
      return text;
    };
  });
}
type Said = { instance: PinoInstance; arguments: ArrayLike<unknown> & Iterable<unknown>; result?: unknown };
const hearChannel = () => builtin("node:diagnostics_channel")?.subscribe("tracing:pino_asJson:end", (said) => {
  const { instance, arguments: line, result } = said as Said;
  quietly(() => pinoWrote(instance, line, result));
});

// winston

const [LEVEL, MESSAGE] = [Symbol.for("level"), Symbol.for("message")];
type Info = Record<string | symbol, unknown>;
type Winston = { level: string; levels: Record<string, number>; transports: Place[] };
type Place = { level?: string; silent?: boolean; handleExceptions?: boolean; format?: { transform(info: Info, options?: unknown): Info | false; options?: unknown } } & Partial<Record<"_write" | "_accept" | "log" | "logv", Called>>;
/** Its level is asked by each of the places that it prints to. */
const isPrintedIn = ({ level, levels }: Winston, to: Place, info: Info) => !to.silent && (info.exception !== true || Boolean(to.handleExceptions)) && levels[to.level ?? level]! >= levels[String(info[LEVEL] ?? info.level)]!;

/** What one place prints of a line. */
function printedOf(info: Info): Printed {
  const text = info[MESSAGE];
  if (typeof text !== "string") return { text: written(info) };
  return text.startsWith("{") && text.endsWith("}") ? { text } : { text: written(info), shown: text };
}
/** The field that holds an error, whatever the app calls it. */
const brokenIn = (info: Info) => Object.keys(info).find((key) => info[key] instanceof Error);
/** Of the lines that go to the places of their logger now. Nothing: it was left out there. */
const going = notes<object, Map<object, Printed | undefined>>("going", { isCopied: true });
/** The one that a place writes, since its format may give another object. */
let line: object | undefined;
/** Each place has a format of its own, which takes out what is not for it, or the whole line. */
function hearPlace(to: Place) {
  once(to, () => {
    const { _write: write, _accept: accept, log, logv } = to;
    const reached = (info: object) => ((line = info), going.get(info)?.set(to, undefined));
    const heard = (info: Info, from = line) => {
      if (from) going.get(from)?.set(to, printedOf(info));
    };
    to._write = function (info, ...rest) {
      const before = line;
      quietly(() => reached(info));
      if (!log) quietly(() => heard(info));
      try {
        return unheard(() => write!.call(this, info, ...rest));
      } finally {
        line = before;
      }
    };
    if (accept) to._accept = function (one: { chunk: object }, ...rest) {
      quietly(() => reached(one.chunk));
      return accept.call(this, one, ...rest);
    };
    if (log) to.log = function (info, ...rest) {
      if (isObject(info)) quietly(() => heard(info));
      return unheard(() => log.call(this, info, ...rest));
    };
    if (logv) to.logv = function (all: { chunk: Info }[], ...rest) {
      quietly(() => all.forEach(({ chunk }) => heard(chunk, chunk)));
      return unheard(() => logv.call(this, all, ...rest));
    };
  });
}
function winstonWrote(logger: Winston, info: Info, heard: Map<object, Printed | undefined>, when?: Moment) {
  for (const to of logger.transports) {
    // One that is still busy with others, or that has not begun.
    if (heard.has(to) || !isPrintedIn(logger, to, info)) continue;
    const made = to.format ? to.format.transform(Object.assign({}, info), to.format.options) : info;
    if (made) heard.set(to, printedOf(made));
  }
  const all = [...heard.values()].filter((one) => one !== undefined);
  const printed = all.filter((one, at) => all.findIndex(({ text, shown }) => text === one.text && shown === one.shown) === at);
  if (!printed.length) return;
  const errorKey = brokenIn(info);
  wrote({ printed, level: String(info[LEVEL] ?? info.level), given: info.message, names: place().hasClasses ? ["context", "label", "service"] : ["label", "service"], errorKey, isBroken: Boolean(errorKey ?? info.stack) }, when);
}
function hearWinston(given: object): boolean {
  const { Logger } = (ownIn(given, "Logger") ?? {}) as { Logger?: { prototype: object } };
  return once(Logger?.prototype, (own) => {
    const { write, push, _transform: format } = own as Record<"write" | "push" | "_transform", Called>;
    /** It may be printed later, after others that wait: in another request by then. */
    const asked = notes<object, Moment>("asked", { isCopied: true });
    let when: Moment | undefined;
    own.write = function (info, ...rest) {
      quietly(() => isObject(info) && asked.set(info, moment()));
      return write.call(this, info, ...rest);
    };
    own._transform = function (info, ...rest) {
      when = isObject(info) ? asked.get(info) : undefined;
      try {
        return format.call(this, info, ...rest);
      } finally {
        when = undefined;
      }
    };
    own.push = function (info, ...rest) {
      if (!isObject(info)) return push.call(this, info, ...rest);
      const [heard, asking] = [new Map<object, Printed | undefined>(), when];
      going.set(info, heard);
      quietly(() => this.transports.forEach(hearPlace));
      try {
        return push.call(this, info, ...rest);
      } finally {
        going.delete(info);
        quietly(() => winstonWrote(this, info as Info, heard, asking));
      }
    };
  });
}

// bunyan

type Bunyan = { streams?: { level: number }[] };
function hearBunyan(given: object): boolean {
  const Logger = ownIn(given, "createLogger") as { prototype?: object } | undefined;
  return once(Logger?.prototype, (own) => {
    const print = own._emit!;
    own._emit = function (this: Bunyan, line: Info & { level: number }, isOnlyText?: boolean, ...rest) {
      const text: unknown = unheard(() => print.call(this, line, isOnlyText, ...rest));
      if (!isOnlyText && this.streams?.some(({ level }) => level <= line.level)) {
        quietly(() => wrote({ printed: [{ text: typeof text === "string" ? text : written(line) }], level: line.level, given: line.msg, names: ["name"], messageKey: "msg", isBroken: isObject(line.err) && "stack" in line.err }));
      }
      return text;
    };
  });
}

// Where they are found

/** What a library gives, from `import * as`, `import` or `require`. */
function ownIn(given: object, has: string): object | undefined {
  const { default: own } = given as { default?: object };
  return [own, given].find((one) => one && has in one);
}
const HEARS: Record<string, (given: object) => boolean> = { pino: hearPino, winston: hearWinston, bunyan: hearBunyan };
/** One that the app gives, or that was just loaded. False: it is not that library. */
export const hearLibrary = (name: string, given: unknown): boolean => Boolean(given) && (name === "evlog" ? speaks(given) : HEARS[name]!(given as object));

/** For Node, where OpenTelemetry hears each library as it is loaded, wherever it is. */
export const loggers: Library<object>[] = Object.entries({ pino: ">=5 <9.10", winston: ">=3 <4", bunyan: ">=1 <3" }).map(([name, versions]) => ({
  name,
  versions,
  follow(exports) {
    quietly(() => hearLibrary(name, exports));
    return {};
  },
}));

/** Anywhere else: those that the app says it has. Loaded once, here or in the app. In a compiled file there is nothing to find. */
export function loadLoggers() {
  try {
    const here = `${process.cwd()}/package.json`;
    const { dependencies = {} } = JSON.parse(builtin("node:fs")!.readFileSync(here, "utf8")) as { dependencies?: Record<string, string> };
    const load = builtin("node:module")!.createRequire(here);
    for (const name of Object.keys(HEARS)) {
      if (!Object.hasOwn(dependencies, name)) continue;
      try {
        hearLibrary(name, load(name));
      } catch {
        // Written down and not installed. The app will say it better.
      }
    }
  } catch {}
}

let isHearing = false;
/** Once in a process. */
export function followLoggers() {
  if (isHearing) return;
  isHearing = true;
  const here = globalThis as unknown as Record<symbol, boolean>;
  if (!here[WRAPPED]) {
    hearChannel();
    hearEvlog();
  }
  here[WRAPPED] = true;
  if (!place().findsLoggers) loadLoggers();
  hearExits();
}
