/** Work that no adapter follows, and a provider that nothing instruments: said around it, in the code that does it. */
import { carrier as carried } from "./work.ts";
import { beginCall, endedCall } from "./called.ts";
import { calls, isAsync } from "./ended.ts";
import { hostOf, logOf } from "./host.ts";
import { arrived } from "./leaving.ts";
import { quietly } from "./quietly.ts";
import { automatic, failures, given as waiting, type Log, openLog } from "./recorder.ts";
import { ambient } from "./runtime.ts";
import { endingLast } from "./steps.ts";

type Job = {
  /** The same at each try, so that Vigie shows them together. */
  id?: string;
  queue?: string;
  /** 1 for the first. */
  attempt?: number;
  /** Whether a failure is the last one. Left out, Vigie says "failed" and never "gave up". */
  last?: boolean;
};
export type RunOptions = {
  /** The string that `vigie.carrier()` gave where this was asked for. */
  from?: string | undefined;
  /** What it is about: `order:7781`. */
  about?: string;
} & (({ is?: "job" } & Job) | ({ is: "cron" | "command" } & { [K in keyof Job]?: never }));
/** What the app did, said to Vigie. Neither queues anything: the app plans the next try first. */
export type Run = { /** It had nothing to do. */ skip(code: string): void; /** It will be done again, and that is no failure. */ retry(code: string, more?: { at?: Date }): void; /** It was refused, for a reason that is no fault of the app. Throw after it when its job has to fail: the job does, and no issue opens. */ deny(code: string): void };
type Said = { is: "skipped" | "later"; code: string; at?: Date };

const US = "@vigiejs/sdk";
/** The customer of the work around it, which is in the same trace. */
function inherited(): string | undefined {
  const { user, context } = ambient();
  return openLog() && (user || Object.keys(context ?? {}).length) ? JSON.stringify({ user, context }) : undefined;
}

/**
 * One run of some work: a cron script, a command, a message of a queue that nothing here follows. A generator is followed
 * until its last value, or until its reader wants no more. A body that is read elsewhere, such as a `Response`, is not.
 *
 *     await vigie.run("reports.nightly", { is: "cron" }, report);
 */
export function run<T>(name: string, work: (run: Run) => T): T;
export function run<T>(name: string, options: RunOptions, work: (run: Run) => T): T;
export function run<T>(name: string, given: RunOptions | ((run: Run) => T), after?: (run: Run) => T): T {
  const [options, work] = typeof given === "function" ? [{} as RunOptions, given] : [given, after!];
  let said: Said | undefined;
  let log: Log | undefined;
  const tools: Run = {
    skip: (code) => void (said = { is: "skipped", code }),
    retry: (code, { at } = {}) => void (said = { is: "later", code, at }),
    // On the event itself, where the end of the job finds it, whoever says that end.
    deny: (code) => void ((said = undefined), quietly(() => log?.set({ outcome: "denied", reason: code }))),
  };
  const around = openLog();
  const { id } = options;
  const begin = id === undefined ? undefined : waiting.get(id);
  if (begin && waiting.delete(id!)) return begin(() => run(name, options, work));
  if (around && options.is !== "command" && automatic().delete(around)) return (log = around), filling(around, name, options, calls(() => work(tools), work), () => said);
  const { last, ...facts } = options as RunOptions & Job;
  const scope = hostOf({ name: US, version: 1 }).run({ ...facts, name, from: facts.from ?? quietly(inherited) });
  log = logOf(scope);
  // It has its name: a run inside it is another one.
  if (log) automatic().delete(log);
  const result = endingLast(
    () => scope.within(() => work(tools)),
    work,
    scope.within,
    () => (!said ? scope.done() : said.is === "skipped" ? scope.skipped(said.code) : scope.later(said.code, { at: said.at })),
    (error) => scope.failed(error, { last }),
  );
  // The promise of an `async` function is new: nobody but its caller waits for it.
  return isAsync(work) ? ((result as Promise<unknown>).finally(arrived) as T) : result;
}

const codeOf = (error: unknown) => {
  const { code, name } = (error ?? {}) as { code?: unknown; name?: unknown };
  return typeof code === "string" && code ? code : typeof name === "string" ? name : "Error";
};
/** Its queue is followed, and has opened the event of this run: this says more of it, and there is no second one. The queue knows how it ends. */
function filling<T>(log: Log, name: string, { about }: RunOptions, work: () => T, said: () => Said | undefined): T {
  quietly(() => log.set({ operation: name, task: { kind: name, ...(about && { key: about }) } }));
  const isDenied = () => log.getContext().outcome === "denied";
  return endingLast(
    work,
    work,
    (ask) => ask(),
    () => {
      const one = said();
      if (!one) return void (isDenied() || log.set({ outcome: "succeeded" }));
      const isSkipped = one.is === "skipped";
      log.set({ outcome: isSkipped ? "skipped" : "retry", taskOutcome: { type: isSkipped ? "SKIPPED" : "RETRY", code: one.code }, ...(one.at && { task: { retryAt: one.at.toISOString() } }) });
    },
    (error) => {
      failures.set(log, { error });
      if (!isDenied()) log.set({ outcome: "failed", reason: codeOf(error), taskOutcome: { type: "FAILED", code: codeOf(error) } });
    },
  );
}

export type Pending<T> = {
  operation: string;
  /** Whom it is asked of. With it, a call that was seen by itself is named, and there is no second one. Without it nothing is merged. */
  host?: string;
  /** How the answer went. Without it, it was answered, and is in no success and in no rate. */
  outcome?: (answer: Awaited<T>) => "ok" | { failed: string };
  /** The answers from 400 on that are no failure here, such as `[404]` for what is not ready yet. Also when the client throws them. */
  expected?: readonly number[];
};
export type Ended = { operation: string; host?: string; status: number; durationMs: number; expected?: readonly number[] };
/**
 * A call to a provider that nothing follows: SMTP, SOAP, a private client. What `fetch` and `http` ask is seen already.
 *
 *     await vigie.call("Mail", { operation: "send" }, () => smtp.send(letter));
 *
 * An answer that comes in parts, as that of a model, is followed to its end when the work is a generator:
 *
 *     const words = vigie.call("Model", { operation: "write" }, async function* () { yield* await model.stream(prompt); });
 */
export function call<T>(provider: string, options: Pending<T>, work: () => T): T;
export function call(provider: string, options: Ended): void;
export function call<T>(provider: string, options: Pending<T> | Ended, work?: () => T): T | void {
  if (!work) return void quietly(() => endedCall(US, { ...(options as Ended), provider }));
  const { operation, host, outcome, expected } = options as Pending<T>;
  const open = quietly(() => beginCall(US, { provider, operation, host, expected }));
  if (!open) return work();
  return endingLast(
    () => open.within(work),
    work,
    open.within,
    (answer) => {
      const how = quietly(() => outcome?.(answer as Awaited<T>));
      open.end(how === "ok" ? { ok: true } : how ? { refused: how.failed } : {});
    },
    (error) => open.end({ error }),
  );
}

/** Who asks, and for which customer, in one string: to be put in one field of a message, and given to `run` as `from`. Of the customer it has the ids, never a name or an e-mail. Nothing when nobody asks. */
export const carrier = (): string | undefined => quietly(carried);
