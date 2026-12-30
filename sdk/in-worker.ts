/**
 * Follows a Worker of Cloudflare: its requests, the messages of its queues and its crons.
 *
 * ```ts
 * export default vigie.worker({ fetch, queue, scheduled } satisfies ExportedHandler<Env>, (env) => ({ service: "shop", url: env.VIGIE_URL, key: env.VIGIE_KEY }));
 * ```
 *
 * There a request may not wait for what another one began, a timer or an answer, and nothing runs between two of them. So
 * each one sends what was said in it before it ends, once its answer is on its way.
 */
import { ending } from "./ended.ts";
import { defineAdapter, lastly, logOf, type RunScope } from "./host.ts";
import { withoutTimers } from "./leaving.ts";
import { type VigieOptions } from "./options.ts";
import { quietly } from "./quietly.ts";
import { answers, automatic, failures, given } from "./recorder.ts";
import { isConnected, open } from "./start.ts";

export * from "./nouns.ts";

const host = defineAdapter({ name: "@vigiejs/sdk/worker", version: 1 });

export type WorkerOptions = Pick<VigieOptions, "service" | "url" | "key" | "environment" | "release"> & { ignore?: { /** Requests to leave out: `/health`. */ paths?: string[] } };
type Later = { waitUntil(promise: Promise<unknown>): void };
type Message = { readonly id: string; readonly body: unknown; readonly attempts: number; ack(): void; retry(options?: never): void };
type Batch = { readonly messages: readonly Message[]; readonly queue: string; ackAll(): void; retryAll(options?: never): void };
type Handler<Given, Back> = (given: Given, env: never, context: never) => Back;
/** What a Worker may have, of which these three are followed. The types of Cloudflare fit it: `satisfies ExportedHandler<Env>`. */
export type Handlers = { fetch?: Handler<never, unknown>; queue?: Handler<never, unknown>; scheduled?: Handler<never, unknown> };
/** The bindings that its handlers take. */
export type EnvOf<Of> = Of extends { queue: (given: never, env: infer Env, ...more: never) => unknown } ? Env : Of extends { scheduled: (given: never, env: infer Env, ...more: never) => unknown } ? Env : Of extends { fetch: (given: never, env: infer Env, ...more: never) => unknown } ? Env : unknown;
/** One that does not answer is not asked again at every request. The SDK waits as long before it tries again. */
const QUIET_MS = 10_000;

export function worker<Of extends Handlers>(handlers: Of, options: { of(env: EnvOf<Of>): WorkerOptions }["of"]): Of {
  let say: (() => Promise<unknown>) | undefined;
  let ignored: readonly string[] = [];
  /** Once for as long as this Worker stays: its bindings are the same for all. Before, there are none. */
  function start(env: unknown) {
    if (say || isConnected()) return;
    const { ignore, ...rest } = options(env as EnvOf<Of>);
    ignored = ignore?.paths ?? [];
    let quietUntil = 0;
    withoutTimers();
    const { send } = open(rest, undefined, (_, ms) => void (ms >= QUIET_MS && (quietUntil = Date.now() + ms)));
    // Each one by itself, and never after another: that one may be of a request that is gone.
    say = async () => (Date.now() < quietUntil ? undefined : quietly(send));
  }

  /** What the app leaves for after its answer says things too. */
  function leaving(context: Later) {
    const left: Promise<unknown>[] = [];
    const waitUntil = context.waitUntil.bind(context);
    // Named first, here and below, as `answered.ts` says: assigned where it is written, it would hold the request long after its answer.
    const alsoLeft: Later["waitUntil"] = (promise) => {
      left.push(promise);
      waitUntil(promise);
    };
    context.waitUntil = alsoLeft;
    return () => {
      if (!say) return;
      const [first, many] = [say(), left.length];
      waitUntil(many ? Promise.all([first, Promise.allSettled(left).then(say)]) : first);
    };
  }

  function followed<Given>(work: (this: unknown, given: Given, env: unknown, context: Later) => unknown, around: (given: Given, work: () => unknown) => Promise<unknown>) {
    return async function (given: Given, env: unknown, context: Later) {
      quietly(() => start(env));
      const leave = quietly(() => leaving(context));
      try {
        return await around(given, () => work.call(handlers, given, env, context));
      } finally {
        quietly(() => leave?.());
      }
    };
  }

  const all: Record<string, unknown> = { ...handlers };
  if (handlers.fetch) all.fetch = followed<Request>(handlers.fetch as never, (request, work) => (ignored.includes(new URL(request.url).pathname) ? Promise.resolve(work()) : ofRequest(request, work)));
  if (handlers.queue) all.queue = followed<Batch>(handlers.queue as never, ofBatch);
  if (handlers.scheduled) all.scheduled = followed<{ cron: string }>(handlers.scheduled as never, ofCron);
  return all as Of;
}

async function ofRequest({ method, headers }: Request, work: () => unknown) {
  const request = host.request({ method, headers });
  const said = () => answers.get(logOf(request)!) ?? {};
  try {
    const answer = await request.within(async () => work());
    request.end({ status: (answer as Response | undefined)?.status, ...said() });
    return answer;
  } catch (error) {
    request.end({ ...said(), error });
    throw error;
  }
}

async function ofCron({ cron }: { cron: string }, work: () => unknown) {
  // One that is asked for by hand, on one's own machine, may have none.
  const run = host.run({ name: cron || "scheduled", is: "cron" });
  const log = logOf(run);
  // A `vigie.run` in it gives it a better name.
  if (log) automatic().add(log);
  try {
    await run.within(async () => work());
    run.done();
  } catch (error) {
    run.failed(error);
    throw error;
  }
}

/** Cloudflare keeps nothing beside a message, so who asks for it is in it: `{ order, from: vigie.carrier() }`. */
const askedBy = (body: unknown) => {
  const { from } = (body ?? {}) as { from?: unknown };
  return typeof from === "string" ? from : undefined;
};

/** One message, from when its work begins to when its queue knows how it went. */
function follow(message: Message, queue: string, isAlone: boolean) {
  let run: RunScope | undefined;
  let working = 0;
  let durationMs: number | null = null;
  let how: ((run: RunScope) => void) | undefined;
  const opened = () => (run ??= host.run({ name: queue, id: message.id, queue, attempt: message.attempts, from: askedBy(message.body) }));
  const end = () => {
    if (!how || working) return;
    const one = opened();
    // In a batch, nobody knows what of its time was for this one, unless the app said so.
    if (!isAlone) lastly(one, { durationMs });
    how(one);
  };
  /** The first word counts, for its queue too. */
  const over = (does: (run: RunScope) => void) => {
    how ??= does;
    end();
  };
  const ack = () => over((run) => run.done());
  const retry = () =>
    over((run) => {
      // It is tried again unless that was the last time, which its queue does not say. With no error, that is what the app wants.
      const failure = failures.get(logOf(run)!);
      if (failure) run.failed(failure.error);
      else run.later("RETRY");
    });
  function within<T>(work: () => T): T {
    working++;
    const began = performance.now();
    const left = () => {
      durationMs = Math.round(performance.now() - began);
      working--;
      end();
    };
    return ending(() => opened().within(work), work, left, left);
  }
  const [saysAck, saysRetry] = [message.ack.bind(message), message.retry.bind(message)];
  const acks: Message["ack"] = () => (saysAck(), ack());
  const retries: Message["retry"] = (options) => (saysRetry(options), retry());
  Object.assign(message, { ack: acks, retry: retries });
  return { ack, retry, within, failed: (error: unknown) => over((run) => run.failed(error)) };
}

async function ofBatch(batch: Batch, work: () => unknown) {
  const { messages, queue } = batch;
  const isAlone = messages.length === 1;
  const all = quietly(() => messages.map((message) => ({ id: message.id, ...follow(message, queue, isAlone) }))) ?? [];
  quietly(() => {
    const [ackAll, retryAll] = [batch.ackAll.bind(batch), batch.retryAll.bind(batch)];
    const acksAll: Batch["ackAll"] = () => (ackAll(), all.forEach((one) => one.ack()));
    const retriesAll: Batch["retryAll"] = (options) => (retryAll(options), all.forEach((one) => one.retry()));
    Object.assign(batch, { ackAll: acksAll, retryAll: retriesAll });
  });
  // Several at once: `vigie.run("parcels.ship", { id: message.id }, …)` says which one the work is for.
  if (!isAlone) for (const { id, within } of all) given.set(id, within);
  try {
    await (isAlone && all[0] ? all[0].within(async () => work()) : work());
    for (const one of all) one.ack();
  } catch (error) {
    for (const one of all) one.failed(error);
    throw error;
  } finally {
    for (const { id } of all) given.delete(id);
  }
}
