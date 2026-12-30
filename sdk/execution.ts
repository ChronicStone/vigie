/** The event of the request or of the run that goes on, as the packages of frameworks give it to an app. The same in each of them. */
import { AsyncLocalStorage } from "node:async_hooks";
import { connectApp } from "./adapter.ts";
import { endsWithin } from "./answered.ts";
import { type AppEventLog } from "./event-log.ts";
import { type Notes, notes } from "./notes.ts";
import { activeContext, idsOf, spanIn } from "./otel.ts";
import { throughOutlet } from "./outlet.ts";
import { runWithEvent as runIn } from "./own-event.ts";
import { endLog, type Log, openLog, openOwn, recorder, recordWith, sendLine } from "./recorder.ts";
import { HTTP } from "./requests.ts";
import { type Started, type StartOptions } from "./start.ts";

/** What an app writes on. */
export type AppLog<Of extends object = Record<string, unknown>> = AppEventLog<Of>;
type Fields = Record<string, unknown>;

/** The trace and the span that go on, which join an event to its trace. */
export const getActiveTraceContext = (): { traceId?: string; spanId?: string } => idsOf(spanIn());

/**
 * The event of each request, by the span of that request. What listens to the end of an answer is called by Node, outside of the
 * work of the request, and OpenTelemetry alone says there which one it is. One for all the copies of this file.
 */
const asked = ((globalThis as unknown as Record<symbol, Notes<object, Log>>)[Symbol.for("vigie@1.asked")] ??= notes("asked"));
const askedBy = () => (activeContext()?.getValue(HTTP) as { span?: object } | undefined)?.span;
const ofSpan = () => {
  const span = askedBy();
  return span && asked.get(span);
};

type Finishing = { error: Error } | { status: number };
/** The event of one request, for a framework whose own code knows when it begins and when it is answered. `response`: the one of Node. */
export function requestLog(request: { method: string; path: string; requestId?: string }, response?: object) {
  const began = performance.now();
  const log = recorder().open({ ...request, requestId: request.requestId || crypto.randomUUID() });
  const span = askedBy();
  if (span) asked.set(span, log);
  if (response) endsWithin(response, (tell) => recorder().within(log, tell));
  return {
    log: log as unknown as AppLog,
    /** Sends it. Gives it as it left. `took`: as it was measured, when it was over before this. */
    finish(how: Finishing, took = Math.round(performance.now() - began)) {
      const { status = 500 } = "error" in how ? { status: statusIn(how.error) } : how;
      if ("error" in how) log.error(how.error);
      log.set({ status });
      return endLog(log, { _durationMs: took, ...(status >= 500 && { _defaultLevel: "error" as const }) });
    },
  };
}
function statusIn(error: object): number {
  const { status, statusCode } = error as Fields;
  return Number(status ?? statusCode) || 500;
}

export type Executing = {
  storage: AsyncLocalStorage<AppLog>;
  /**
   * The event of the request or the job going on, or nothing: for code that a script or a test runs too, where `useLogger()` throws.
   * @deprecated Until 3.0. Write with the logger of your app, or say it with `set` of a `vigie.context`, which works everywhere.
   */
  getActiveLogger: () => AppLog | undefined;
  /**
   * The event of the request or the job going on: `useLogger().set({ order: { id } })`.
   * @deprecated Until 3.0. Write with the logger of your app, or say it with `set` of a `vigie.context`.
   */
  useLogger: <Of extends object = Fields>() => AppLog<Of>;
  /**
   * One event around any piece of work outside a request: a script, a cron, a queue job.
   * @deprecated Until 3.0. Use `vigie.run(name, work)`, and the logger of your app in it.
   */
  runWithEvent: <Result>(event: Fields, execute: (logger: AppLog) => Result | Promise<Result>) => Promise<Result>;
};
/** `whose`: what makes an event here, for whoever asks for one where there is none. */
export function executing(whose: string): Executing {
  const key = Symbol.for("vigie@1.execution");
  // Two copies of a package in one process write on the same event.
  const storage = ((globalThis as unknown as Record<symbol, AsyncLocalStorage<AppLog>>)[key] ??= new AsyncLocalStorage<AppLog>());
  recordWith({ ...throughOutlet, current: () => (storage.getStore() as Log | undefined) ?? ofSpan(), within: (log, work) => storage.run(log as unknown as AppLog, work) });

  function useLogger<Of extends object = Fields>(): AppLog<Of> {
    const log = storage.getStore();
    if (!log) throw new Error(`useLogger() was called where no request and no job goes on. ${whose}, or wrap the work in runJob() or runWithEvent(). Code that also runs elsewhere asks with getActiveLogger().`);
    return log as AppLog<Of>;
  }
  const runWithEvent = <Result>(event: Fields, execute: (logger: AppLog) => Result | Promise<Result>) => runIn(event, (log) => execute(log as unknown as AppLog));
  return { storage, getActiveLogger: () => storage.getStore(), useLogger, runWithEvent };
}

let started: Started | undefined;
/**
 * From here on, `checkout.paid.emit(…)` of `@vigiejs/sdk` leaves like the events of the requests: masked, printed and kept
 * with them, and with the request or the run it was said in. Nobody calls `vigie.start()` in an app that has a package of ours.
 */
export function connectEvents({ service, url, key, release, environment }: Pick<StartOptions, "service" | "url" | "key" | "release" | "environment">): void {
  started?.stop();
  started = connectApp({
    service,
    url: url || undefined,
    key: key || undefined,
    release,
    environment,
    current: () => recorder().current(),
    traced() {
      // Without OpenTelemetry, a request is in the trace of the page that asked for it.
      const { traceId, spanId } = recorder().current()?.getContext() ?? {};
      return { ...(typeof traceId === "string" && { traceId, ...(typeof spanId === "string" && { spanId }) }), ...getActiveTraceContext() };
    },
    emit(event, { level, durationMs }) {
      const line = openOwn(event);
      if (level) line.setLevel(level);
      line.emit(durationMs === undefined ? undefined : { _durationMs: durationMs });
    },
  });
}
/** What this process counted, and what it can say, before it ends. */
export const flushEvents = async () => started?.flush();

/** On the event of the work that does it, or on one of its own when nothing is going on. */
export function note(message: string, fields: (before: Fields) => Fields, operation: string, failed = false): void {
  const current = openLog();
  if (current) return void current.set(fields(current.getContext()));
  const line = openOwn({ operation, action: operation, message, ...fields({}), ...getActiveTraceContext() });
  if (failed) line.setLevel("error");
  sendLine(line);
}
