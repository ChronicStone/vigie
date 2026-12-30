/**
 * The event of one request, one job or one command, while it goes on: whoever has it writes what matters on it, and it leaves
 * once, whole, when the work is over. It is ours: an app says what it has to say with its own logger, or with a context.
 */
import { serializeError } from "./errors.ts";
import { say } from "./say.ts";

type Wire = Record<string, unknown>;
export type Level = "debug" | "info" | "warn" | "error" | "fatal";
/** Only a part of each object may be given: it is added to what is there. */
type Part<T> = T extends readonly unknown[] | Date | ((...given: never) => unknown) ? T : T extends object ? { [K in keyof T]?: Part<T[K]> } : T;
type Given<T> = Part<T> & Wire;
export type EventLog<T extends object = Wire> = {
  /** Adds to the event. An object is merged with what is there, a list goes on after it, and what is null or undefined says nothing. */
  set(fields: Given<T>): void;
  /** A line inside the event, and fields for it. */
  info(message: string, fields?: Given<T>): void;
  debug(message: string, fields?: Given<T>): void;
  /** The same, and the event is a warning unless something worse is said. */
  warn(message: string, fields?: Given<T>): void;
  /** What went wrong. The event is an error. */
  error(error: Error | string, fields?: Given<T>): void;
  /** The same, and nothing after it can go on. */
  fatal(error: Error | string, fields?: Given<T>): void;
  /** The same as `debug`. */
  trace(message: string, fields?: Given<T>): void;
  /** Who did what to what, under `audit`. Its event is never thrown away. */
  audit: Audits;
  /** Nobody has to read it: of a request or a run, only what Vigie counts by leaves. One that failed leaves whole. */
  discard(): void;
  /** Whatever was said in it. */
  setLevel(level: Level): void;
  /** All that was said until now. */
  getContext(): T & Wire;
  /** Sends it. Whoever opened it does this: Vigie, for a request, a job and `runWithEvent`. Gives it as it left, or nothing when it had left already. */
  emit(how?: Emitting): Wire | null;
};
/** Fields as `{ action: "order.refund", actor: { type: "user", id }, target: { type: "order", id } }`. Left out, its `outcome` is `success`. */
type Audits = {
  (fields: object): void;
  /** One that was refused, and why. */
  deny(reason: string, fields: object): void;
};
/** Where the event of a request or a run goes on. */
export type AppEventLog<T extends object = Wire> = EventLog<T> & {
  /** Work that goes on after the request, with an event of its own, which has the id and the trace of the request. In it `useLogger()` gives that one. It never throws, and what it gives is over when the work is. */
  fork(operation: string, work: () => unknown): Promise<void>;
};
/** `_durationMs`: as it was measured. `_defaultLevel`: when nothing worse was said. */
export type Emitting = { _durationMs?: number; _defaultLevel?: Level };

const BROKEN: Level[] = ["error", "fatal"];
const LEVELS: Level[] = ["debug", "info", "warn", "error", "fatal"];
const worse = (one: Level, other: Level = "debug") => (LEVELS.indexOf(one) < LEVELS.indexOf(other) ? other : one);
const isPlain = (value: unknown): value is Wire => typeof value === "object" && value !== null && [Object.prototype, null].includes(Object.getPrototypeOf(value));
/** An object that holds itself has no end. */
const DEEPEST = 30;
/** Into a copy of each object on the way, so that neither what the app gave nor what `getContext` gave before is written on. */
function merge(into: Wire, more: Wire, keepsNull: boolean, deep = 0): Wire {
  for (const [name, given] of Object.entries(more)) {
    if (given === undefined || (given === null && !keepsNull) || name === "__proto__") continue;
    const before = into[name];
    if (given === before) continue;
    const value = given instanceof Error ? serializeError(given) : given;
    if (Array.isArray(value)) into[name] = Array.isArray(before) ? [...before, ...(value as unknown[])] : value;
    else into[name] = isPlain(value) && isPlain(before) && deep < DEEPEST ? merge({ ...before }, value, keepsNull, deep + 1) : value;
  }
  return into;
}

/** `leave` is told once, with all that was said, how bad it was and how long it took, and gives what left. `keepsNull`: a null is sent as one, and says nothing otherwise. */
export function eventLog(fields: Wire, leave: (event: Wire, level: Level, durationMs: number, isUnread: boolean) => Wire | null, keepsNull = false): EventLog {
  const all: Wire = {};
  const add = (more: Wire) => merge(all, more, keepsNull);
  add(fields);
  const began = performance.now();
  let [chosen, worst, least]: (Level | undefined)[] = [];
  let [hasLeft, isUnread] = [false, false];
  /** Said after it left, it would be lost without a word. */
  const isLate = (what: string, names: readonly string[]) => {
    if (hasLeft) say(`log.${what}() came after its event had left, so ${names.length ? names.join(", ") : "it"} is not in it. Work that goes on after its request has an event of its own in runWithEvent() or runJob().`);
    return hasLeft;
  };
  const line = (level: Level) => (message: string, more: Wire = {}) => {
    if (isLate(level, ["message", ...Object.keys(more)])) return;
    if (level === "warn") worst ??= level;
    add({ requestLogs: [{ level, message, timestamp: new Date().toISOString() }] });
    const { requestLogs: _, ...rest } = more;
    add(rest);
  };
  const breaks = (how: "error" | "fatal") => (error: Error | string, more: Wire = {}) => {
    if (isLate(how, ["error", ...Object.keys(more)])) return;
    if (worst !== "fatal") worst = how;
    add(more);
    if (typeof error === "string") {
      error = new Error(error);
      // From where the app said it.
      Error.captureStackTrace?.(error, log[how]);
    }
    add({ error });
  };
  const audit = (fields: object) => void (isLate("audit", ["audit"]) || add({ audit: { outcome: "success", ...fields } }));
  const log: EventLog = {
    set: (more) => void (isLate("set", Object.keys(more)) || add(more)),
    info: line("info"),
    debug: line("debug"),
    warn: line("warn"),
    trace: line("debug"),
    error: breaks("error"),
    fatal: breaks("fatal"),
    audit: Object.assign(audit, { deny: (reason: string, fields: object) => audit({ ...fields, outcome: "denied", reason }) }),
    discard: () => void (isLate("discard", []) || (isUnread = true)),
    setLevel: (level: Level, isLeast?: boolean) => void (isLate("setLevel", ["level"]) || (isLeast ? (least = worse(level, least)) : (chosen = level))),
    getContext: () => ({ ...all }),
    emit({ _durationMs: durationMs, _defaultLevel: usual } = {}) {
      if (hasLeft) return null;
      hasLeft = true;
      const measured = typeof all.durationMs === "number" ? all.durationMs : performance.now() - began;
      const level = worse(chosen ?? (worst && worst !== "warn" ? worst : (usual ?? worst ?? "info")), least);
      return leave(all, level, Math.round(durationMs ?? measured), isUnread && !BROKEN.includes(level) && !all.audit);
    },
  };
  return log;
}
