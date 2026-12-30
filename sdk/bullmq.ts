/**
 * Follows the jobs of BullMQ through the slot that it keeps for telemetry:
 *
 * ```ts
 * const { observe } = vigieBullMQ();
 * const labels = observe(new Queue("labels", { connection }));
 * const worker = observe(new Worker("labels", print, { connection }));
 * ```
 */
import { defineAdapter, type RunScope } from "./host.ts";
import { beginJob, type BullJob, endJob, followEnds, isGoing, jobId, type Listens, logOfJob, loseJob, whyNotKept } from "./jobs.ts";
import { keyOf } from "./known.ts";
import { quietly } from "./quietly.ts";
import { say } from "./say.ts";

/** What BullMQ hands from one of these to the next: the step it is in, and its job. What goes on around the work is in our own store. */
type Place = { step?: { kind: number; run?: RunScope }; job?: BullJob };
type Values = Record<string, unknown>;
export type BullMQSpan = {
  setSpanOnContext(context: any): any;
  setAttribute(name: string, value: any): void;
  setAttributes(values: Values): void;
  addEvent(name: string, values?: Values): void;
  recordException(error: any, time?: any): void;
  end(): void;
};
export type BullMQTelemetry = {
  tracer: { startSpan(name: string, options?: { kind: number }, context?: any): BullMQSpan };
  contextManager: {
    root(): any;
    active(): any;
    with<Work extends (...given: any[]) => any>(context: any, work: Work): ReturnType<Work>;
    getMetadata(context: any): string;
    fromMetadata(context: any, metadata: string): any;
  };
  /**
   * A `Worker`, as it is made: each of its jobs is a run, with how it ended. A `Queue`: what is added and when, and the job goes
   * on in the trace of who asked for it. If you want it, its `QueueEvents`: how long each job was ready before a worker took it,
   * which nothing else knows. Gives back what it was given, which needs no `telemetry` in its options.
   */
  observe<One extends Listens & { name: string }>(one: One): One;
};

const [PRODUCER, CONSUMER] = [3, 4];
const host = defineAdapter({ name: "@vigiejs/sdk/bullmq", version: 1 });

/** Each time a job was ready, and when a worker took it, on the one clock of Redis. The first time is the first of the list. */
type Waited = { since?: number; waits: (number | undefined)[] };
const MOST = 10_000;
/** `1798566137902-0` */
const timeOf = (id: string) => Number(id.split("-")[0]);

export function vigieBullMQ(): BullMQTelemetry {
  /** A job says who asked for it with one text, and many have the same. From the time a worker takes it to the time it begins, it says which job it is. */
  const tickets = new Map<string, { job: BullJob; was: NonNullable<BullJob["opts"]>["telemetry"] }>();
  let last = 0;
  const waited = new Map<string, Waited>();

  function beginStep(kind = 0, { job }: Place = {}): BullMQSpan {
    const step: Place["step"] & {} = { kind };
    let lost: string | undefined;
    if (kind === CONSUMER) {
      if (job) quietly(() => (step.run = beginJob(host, job)));
      else sayOnce();
    }
    return {
      setSpanOnContext: () => ({ step }),
      setAttribute() {},
      setAttributes() {},
      addEvent() {},
      // It could not write down how the job went, and may still do it.
      recordException: (error: unknown) => void (lost = whyNotKept(error)),
      end() {
        // It said how each job ended before this. One without an end was put back by its own work, or somebody else has it.
        if (!job || !isGoing(job)) return;
        if (lost !== undefined) loseJob(job, lost);
        else if ((job as { queue?: { closing?: unknown } }).queue?.closing) loseJob(job, "its worker was closed");
        else endJob(job, (run) => run.later("PUT_BACK"));
      },
    };
  }
  const telemetry: BullMQTelemetry = {
    tracer: { startSpan: (_, options, place) => beginStep(options?.kind, place as Place) },
    contextManager: {
      root: () => ({}),
      active: () => ({}),
      with: ({ step }: Place, work) => (step?.run ? step.run.within(() => work()) : work()) as never,
      // Also asked when a job goes back for another try, which keeps what it had.
      getMetadata: ({ step }: Place) => (step?.kind === PRODUCER ? host.carrier() : undefined) as string,
      fromMetadata(place: Place, metadata) {
        const ticket = tickets.get(metadata);
        if (!ticket) return place;
        tickets.delete(metadata);
        const { job, was } = ticket;
        job.opts!.telemetry = was;
        return { ...place, job };
      },
    },
    observe(one) {
      const { opts } = one as { opts?: { telemetry?: unknown } };
      // BullMQ reads it at each job. A worker begins no job in the turn that made it.
      if (opts && (isWorker(one) || "add" in one)) opts.telemetry ??= telemetry;
      if (isWorker(one)) {
        if (opts?.telemetry !== telemetry) say(`The worker of ${one.name} has another telemetry in its options, so its jobs are not followed: leave it out, and telemetry.observe(worker) gives it that of Vigie.`);
        one.on("active", (job: BullJob) =>
          quietly(() => {
            const id = `vigie:${++last}`;
            job.opts ??= {};
            tickets.set(id, { job, was: job.opts.telemetry });
            job.opts.telemetry = { ...job.opts.telemetry, metadata: id };
          }),
        );
        followEnds(one, (job) => {
          const { waits } = waited.get(`${job.queueName} ${job.id}`) ?? {};
          const waitMs = job.attemptsStarted === undefined ? undefined : waits?.[job.attemptsStarted - 1];
          if (waitMs !== undefined) logOfJob(job)?.set({ task: { waitMs } });
        });
      } else if ("add" in one) one.on("waiting", (job: BullJob) => quietly(() => noteAdded(job)));
      else hearOf(one);
      return one;
    },
  };

  function noteAdded(job: BullJob) {
    const { name = job.queueName ?? "job", queueName: queue, timestamp = Date.now(), data } = job;
    const [id, delay] = [jobId(job.id, queue), job.opts?.delay ?? 0];
    if (id) host.queued({ name, id, queue, about: keyOf(name, data), askedAt: new Date(timestamp), ...(delay > 0 && { readyAt: new Date(timestamp + delay) }) });
  }
  /** Only of a job that was seen from its first day: of any other, nobody knows which time this is. */
  function hearOf(events: Listens & { name: string }) {
    const keyFor = (id: string) => `${events.name} ${id}`;
    events.on("added", ({ jobId: id }: { jobId: string }) => {
      waited.set(keyFor(id), { waits: [] });
      if (waited.size > MOST) waited.delete(waited.keys().next().value!);
    });
    events.on("waiting", ({ jobId: id }: { jobId: string }, at: string) => {
      const one = waited.get(keyFor(id));
      if (one) one.since = timeOf(at);
    });
    events.on("active", ({ jobId: id }: { jobId: string }, at: string) => {
      const one = waited.get(keyFor(id));
      if (!one) return;
      one.waits.push(one.since === undefined ? undefined : Math.max(0, timeOf(at) - one.since));
      one.since = undefined;
    });
  }
  return telemetry;
}

let isSaid = false;
function sayOnce() {
  if (isSaid) return;
  isSaid = true;
  say("A worker of BullMQ has the telemetry of Vigie, and is not observed, so its jobs are not followed: telemetry.observe(worker).");
}
const isWorker = (one: object): one is { opts?: { telemetry?: unknown }; name: string } & Listens => "concurrency" in one && !("add" in one);
