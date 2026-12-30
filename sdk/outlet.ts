/**
 * Where an event goes once its work is over, in an app that has a framework of ours: masked, to Vigie, and to the terminal of
 * whoever writes the app.
 */
import { type AppEventLog, eventLog, type Level } from "./event-log.ts";
import { answeredNow } from "./answered.ts";
import { isLogger } from "./evlog.ts";
import { atLast } from "./leaving.ts";
import { unheard } from "./lines.ts";
import { masked } from "./masks.ts";
import { runWithEvent } from "./own-event.ts";
import { sayOutcome } from "./outcomes.ts";
import { pretty } from "./pretty.ts";
import { quietly } from "./quietly.ts";
import { type Log, type Recorder } from "./recorder.ts";
import { type Records, recordsTo, summaryOf } from "./records.ts";
import { type Wire } from "./runtime.ts";

export type OutletOptions = {
  service: string;
  environment: string;
  release?: string;
  /** Without one nothing is sent, and in production each event is printed as a line of JSON, so that nothing is lost. */
  url?: string;
  key?: string;
  /** Also in the terminal. Left out: outside production. */
  pretty?: boolean;
};
type Outlet = { stamps: Wire; isProduction: boolean; records?: Records; prints?: "pretty" | "json"; /** The app said so. */ isAsked: boolean };
type Place = { outlet?: Outlet; heard: Set<(event: Wire) => void>; /** Of another event of a run that has one: it says the rest there, and does not leave. */ joins?: (event: Wire) => boolean };
/** One for all the copies of the SDK in this process, as `runtime.ts` does. */
const place = (): Place => ((globalThis as unknown as Record<symbol, Place>)[Symbol.for("vigie@1.outlet")] ??= { heard: new Set() });

export function openOutlet({ service, environment, release, url, key, pretty: isPretty }: OutletOptions): void {
  const { env } = process;
  const isProduction = environment === "production";
  const stamps = {
    service,
    environment,
    version: release ?? env.APP_VERSION,
    commitHash: env.COMMIT_SHA || env.GITHUB_SHA || env.VERCEL_GIT_COMMIT_SHA || env.CF_PAGES_COMMIT_SHA,
    region: env.VERCEL_REGION || env.AWS_REGION || env.FLY_REGION || env.CF_REGION,
  };
  place().outlet = {
    stamps: Object.fromEntries(Object.entries(stamps).filter(([, value]) => value)),
    isProduction,
    isAsked: isPretty === true,
    records: url ? recordsTo({ url, key, service, release }) : undefined,
    // In production what goes to Vigie is not printed too: the host would keep every line a second time.
    prints: (isPretty ?? !isProduction) ? "pretty" : url ? undefined : "json",
  };
}
export const joinWith = (joins: Place["joins"]) => void (place().joins = joins);
/** Sends what waits, for the last time. */
export const flushOutlet = (most?: number) => atLast(() => (quietly(answeredNow), place().outlet?.records?.flush()), most);
/** Each event as it leaves, also where there is no Vigie: for a test, which may run a piece of the app without the app. */
export function hearEvents(hear: (event: Wire) => void): () => void {
  place().heard.add(hear);
  return () => void place().heard.delete(hear);
}

const lasted = (ms: number) => (ms < 1_000 ? `${Math.round(ms)}ms` : `${(ms / 1_000).toFixed(2)}s`);
type Said = { level: string; durationMs: number; timestamp?: string };
const stamped = (event: Wire, { level, durationMs, timestamp = new Date().toISOString() }: Said): Wire => {
  const all: Wire = { ...place().outlet?.stamps, ...event, timestamp, level, durationMs, duration: lasted(durationMs) };
  all.message = summaryOf(all);
  return all;
};
function print(event: Wire) {
  const { prints: how, isAsked } = place().outlet ?? {};
  // Its logger tells the terminal already.
  if (!how || (!isAsked && isLogger())) return;
  // It is on its way to Vigie: whoever listens to what the app prints has nothing to send of it.
  unheard(() => {
    if (how === "pretty") process.stdout.write(`${pretty(event)}\n`);
    else console[event.level === "error" || event.level === "fatal" ? "error" : event.level === "warn" ? "warn" : "log"](JSON.stringify(event));
  });
}
function leave(event: Wire) {
  for (const hear of place().heard) hear(event);
  place().outlet?.records?.keep(event);
}

/** With what is no line for a person, such as how a queue stands every minute: it goes to Vigie, and not to the terminal. */
export function sendUnprinted(fields: Wire): void {
  leave({ ...place().outlet?.stamps, timestamp: new Date().toISOString(), level: "info", ...masked(fields) });
}

/** The end of an event that we wrote. */
function ended(all: Wire, level: Level, durationMs: number, isUnread: boolean): Wire | null {
  const { joins, outlet, heard } = place();
  if (joins?.(all)) return null;
  // Nobody has it.
  if (!heard.size && !outlet?.records && !outlet?.prints) return { ...all, level };
  quietly(() => sayOutcome(all));
  if (isUnread || (outlet?.isProduction && level === "debug")) return counted(all, { level, durationMs });
  const event = stamped(masked(all), { level, durationMs });
  quietly(() => print(event));
  leave(event);
  return event;
}
export function ourLog(fields: Wire): Log {
  const log = eventLog(fields, ended);
  const fork: AppEventLog["fork"] = async (operation, work) => {
    const { requestId, traceId, spanId } = log.getContext();
    // It is said on its own event, and whoever does not wait for it must not end with the process.
    await runWithEvent({ operation, requestId, traceId, spanId }, work).catch(() => {});
  };
  return Object.assign(log, { fork });
}

// ── What was not kept ───────────────────────────────────────────────────────────────────────────────────────────────

const KEPT = ["method", "path", "requestId", "status", "outcome", "reason", "operation", "command", "cause", "workerId", "traceId", "spanId"];
/** Of those that hold more than what Vigie counts. */
const PARTS: Record<string, readonly string[]> = {
  // A flow and an entity may know their thing by what its address says.
  route: ["name", "pattern", "params"],
  task: ["kind", "id", "attempt", "run", "queue", "key", "waitMs"],
  taskOutcome: ["type", "code", "last"],
  user: ["id"],
  db: ["queries", "durationMs", "repeatedQueries"],
};
const isFields = (value: unknown): value is Wire => typeof value === "object" && value !== null;
const some = (of: unknown, names: readonly string[]) => (isFields(of) ? Object.fromEntries(names.flatMap((name) => (of[name] === undefined ? [] : [[name, of[name]]]))) : {});

/** The request or the run without its line: its figures, and whom it was for. Never a field of the app. */
function counted(all: Wire, how: Said): Wire | null {
  const { error } = all;
  const isWork = Boolean(all.task ?? all.command ?? (all.method && all.path));
  if (!isWork && !error) return null;
  const parts = Object.entries(PARTS).flatMap(([name, names]) => {
    const part = some(all[name], names);
    return Object.keys(part).length ? [[name, part]] : [];
  });
  const event = stamped(masked({ ...some(all, KEPT), ...Object.fromEntries(parts), ...(isFields(error) && { error: some(error, ["name", "message", "code"]) }), "vigie.counted": true }), how);
  leave(event);
  return event;
}

/** For the package of a framework: its events are opened here, and leave from here. */
export const throughOutlet: Pick<Recorder, "open"> = { open: ourLog };
