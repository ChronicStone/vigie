/** What a job of BullMQ, or of Bull, says of itself, the same wherever it is followed: with the slot that BullMQ keeps for telemetry, or in Nest. */
import { type Host, lastly, logOf, lose, type RunFacts, type RunScope } from "./host.ts";
import { keyOf, payloadOf } from "./known.ts";
import { missedBeat, outageOf } from "./losses.ts";
import { quietly } from "./quietly.ts";
import { whyOf } from "./why.ts";

/** Of the job as the library gives it, and nothing that has to be asked of Redis. */
export type BullJob = {
  id?: string | number;
  name?: string;
  queueName?: string;
  /** Bull has it here. */
  queue?: { name?: unknown };
  data?: unknown;
  opts?: { attempts?: number; delay?: number; telemetry?: { metadata?: string } };
  timestamp?: number;
  processedOn?: number | null;
  finishedOn?: number | null;
  /** Until its next try, once it failed. */
  delay?: number;
  attemptsMade?: number;
  /** Also those that ended nowhere: a worker that stopped, a job that put itself off. */
  attemptsStarted?: number;
  /** Of the schedule that made it. */
  repeatJobKey?: string;
};
export type Listens = { on(event: string, listener: (...said: any[]) => void): unknown; listenerCount?(event: string): number; name?: string; closing?: unknown; /** The connection of ioredis: here in BullMQ 5, on its backend in 6. */ client?: Promise<Listens>; backend?: { client?: Promise<Listens> } };

const queueOf = ({ queueName, queue }: BullJob) => queueName ?? (typeof queue?.name === "string" ? queue.name : undefined);
/** A queue counts its jobs 1, 2, 3, and so does the next one. The name of the queue tells them apart. */
export const jobId = (id: unknown, queue: string | undefined) => (id === undefined || id === null ? undefined : /^\d+$/.test(String(id)) && queue ? `${queue}:${String(id)}` : String(id));

type Running = { scope: RunScope; isOver: boolean };
const running = new WeakMap<object, Running>();

export function beginJob(host: Host, job: BullJob, facts: Partial<RunFacts> = {}): RunScope {
  const queue = queueOf(job);
  const name = facts.name ?? job.name ?? queue ?? "job";
  const { attemptsStarted, attemptsMade } = job;
  const scope = host.run({
    id: jobId(job.id, queue),
    queue,
    attempt: attemptsStarted || (attemptsMade === undefined ? undefined : attemptsMade + 1),
    // Each one that a schedule makes keeps who made the schedule, and a clock asked for it.
    from: job.repeatJobKey ? undefined : job.opts?.telemetry?.metadata,
    about: keyOf(name, job.data),
    ...facts,
    name,
  });
  const payload = payloadOf(name, job.data);
  if (payload) logOf(scope)?.set({ task: { payload } });
  running.set(job, { scope, isOver: false });
  return scope;
}

/** Whether nobody has said yet how it ended. */
export const isGoing = (job: object) => running.get(job)?.isOver === false;
/** The first end counts. */
export function endJob(job: object, end: (scope: RunScope) => void) {
  const one = running.get(job);
  if (!one || one.isOver) return;
  one.isOver = true;
  quietly(() => end(one.scope));
}
export const failJob = (job: BullJob, error: unknown, last: boolean | undefined) =>
  endJob(job, (scope) => {
    if (last === false && job.delay) lastly(scope, { task: { retryAt: new Date(Date.now() + job.delay).toISOString() } });
    scope.failed(error, { last });
  });
export const loseJob = (job: object, why: string) => endJob(job, (scope) => lose(scope, why));

/** What BullMQ answers when it cannot write down how a job went: a number, the same in each version. */
const NOT_KEPT: Record<string, string> = { "-1": "the job was removed", "-2": "its lock had run out", "-6": "another worker had its lock" };
export const whyNotKept = (error: unknown) => NOT_KEPT[String((error as { code?: unknown } | null)?.code)] ?? whyOf(error);

/** A blink of Redis is no outage. */
const LEAST = 1_000;
const MOST = 1_000;
/** What its worker says to nobody in particular: a lock that could not be kept, a job whose end could not be written, and Redis that is away. */
function followLosses(worker: Listens) {
  const active = new Map<string, BullJob>();
  worker.on("active", (job: BullJob) => {
    if (active.size > MOST) for (const [id, one] of active) if (!isGoing(one)) active.delete(id);
    active.set(String(job.id), job);
  });
  const over = (job?: BullJob) => void (job && active.delete(String(job.id)));
  worker.on("completed", over);
  worker.on("failed", over);
  worker.on("lockRenewalFailed", (ids: readonly string[]) => {
    for (const id of ids) quietly(() => active.has(id) && missedBeat(logOfJob(active.get(id)!), { why: "its lock was not there any more" }));
  });
  worker.on("error", (error: Error & { code?: unknown }) => {
    const id = /\bjob (.{1,200}?)\. moveTo(?:Finished|Completed|Failed)\b/.exec(String(error?.message))?.[1];
    const job = id === undefined ? undefined : active.get(id);
    if (job) loseJob(job, whyNotKept(error));
    // An app that listens to none has BullMQ print them. Our own ear does not change that.
    if (worker.listenerCount?.("error") === 1) console.error(error);
  });
  const outage = outageOf(`The queue ${worker.name ?? ""}`.trim(), { queue: worker.name, saysStart: true, least: LEAST });
  (worker.client ?? worker.backend?.client)?.then((client) => {
    let last: unknown;
    client.on("error", (error: unknown) => void (last = error));
    client.on("close", () => void (worker.closing || quietly(() => outage.fails(last === undefined ? "the connection was closed" : whyOf(last)))));
    client.on("ready", () => quietly(() => ((last = undefined), outage.works())));
  }, () => {});
}

const followed = new WeakSet<object>();
/**
 * How each job of it ended, as BullMQ wrote it down. `finishedOn` says whether it is over: a job can be given up long before
 * it has tried as many times as it may. `before`: what else there is to say, while its run can still be written on.
 */
export function followEnds(worker: Listens, before: (job: BullJob) => void = () => {}) {
  if (followed.has(worker)) return;
  followed.add(worker);
  quietly(() => followLosses(worker));
  worker.on("completed", (job: BullJob) => endJob(job, (scope) => (quietly(() => before(job)), scope.done())));
  // One that another worker had lost comes without its job.
  worker.on("failed", (job: BullJob | undefined, error: unknown) => {
    if (!job) return;
    quietly(() => isGoing(job) && before(job));
    failJob(job, error, Boolean(job.finishedOn));
  });
}
export const logOfJob = (job: object) => {
  const one = running.get(job);
  return one && logOf(one.scope);
};
