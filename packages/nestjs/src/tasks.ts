import { trace } from '@opentelemetry/api'
import { randomUUID } from 'node:crypto'
import { beginJob, type BullJob, calls, endJob, ending, failJob, followEnds, isOurs, KIND, lastly, type Listens, type Log, logOf, lose, loseJob, openOwn, quietly, run as runOf, stepOf } from '@vigiejs/sdk/app'
import { around, metadataOf } from './around.js'
import { type AppLog, executionStorage, host, useLogger } from './execution.js'
import { moduleOf } from './modules.js'
import { inStep } from './step.js'

export type RunInfo = {
  /** What the job is called, dotted: `emails.send`, `invoices.sync`. One row per name in Jobs. */
  kind: string
  /** This run's id, stable across retries, so Vigie can show every try of one run. */
  id?: string
  /** What this run is about: `order:o_7781`. For a job of a queue that Vigie knows, it is read from the payload. */
  key?: string
  /** 1 for the first try. */
  attempt?: number
  /** The queue it came from. */
  queue?: string
  /** How long it waited in the queue before starting, in milliseconds. */
  waitMs?: number
  /** The provider it talks to, such as `paynest`, for Services. */
  integration?: string
}

export type RunOutcome = 'succeeded' | 'failed' | 'skipped' | 'retry'

type Tools = {
  /** @deprecated Until 3.0. Write with the logger of your app, or say it with `set` of a `vigie.context`. */
  log: AppLog
  skip: (code: string, why?: string) => void
  retry: (code: string, why?: string) => void
}

/** What a run turned out to be, when only the queue knows: tried again, how long it took, or `lost`, its result not kept and why. */
export type Ends = { more?: boolean; took?: number; lost?: string }
/** The runs that are a message of an outbox: the consumers that did it, and those whose inbox had it already. */
export const messages = new WeakMap<AppLog, { did: Set<string>; had: Set<string> }>()

const mark = (log: AppLog, outcome: 'skipped' | 'retry', code: string, why?: string) => log.set({ outcome, taskOutcome: { type: outcome.toUpperCase(), code, ...(why ? { reason: why } : {}) } })

/**
 * Wraps one try of a job in an event, which Jobs shows.
 * Throwing marks it failed. Call `skip(reason)` or `retry(reason)` to say so instead.
 */
export async function runJob<Result>({ kind, key, waitMs, integration, ...info }: RunInfo, run: (tools: Tools) => Result | Promise<Result>) {
  return runOf(kind, { ...info, about: key }, async () => {
    const log = executionStorage.getStore() ?? (openOwn({}) as unknown as AppLog)
    say(log, { waitMs, integration })
    return run({ log, skip: (code, why) => mark(log, 'skipped', code, why), retry: (code, why) => mark(log, 'retry', code, why) })
  })
}
/** What the contract of adapters has no word for. */
function say(log: Log | undefined, task: Record<string, unknown>) {
  const known = Object.fromEntries(Object.entries(task).filter(([, value]) => value !== undefined))
  if (Object.keys(known).length) log?.set({ task: known })
}

type Attempt = RunInfo & { more?: boolean; /** What its queue kept of who asked for it, and for which customer. */ carrier?: string; payload?: Record<string, unknown>; causedBy?: string }
function sayModule(step: { setAttribute(name: string, value: string): unknown } | undefined, of: unknown) {
  const module = moduleOf(of)
  if (module && isOurs()) quietly(() => step?.setAttribute('vigie.module', module))
}
type Run = ReturnType<typeof host.run>
/** In the step of the run, which says its module. */
const inRun = <Result>(run: Run, of: unknown, work: () => Result) =>
  run.within(() => {
    sayModule(stepOf(run), of)
    return work()
  })

/**
 * One attempt around a method that may or may not be async. A sync method stays sync: it returns its
 * own value, and the event is sent before it returns. A promise is awaited for the outcome only.
 */
export function attempt<Result>({ kind, id, key, attempt: nth, queue, more, carrier, ...task }: Attempt, work: (ends: Ends) => Result, of?: unknown): Result {
  const run = host.run({ name: kind, id, attempt: nth, queue, about: key, from: carrier })
  const log = logOf(run) as AppLog | undefined
  say(log, task)
  const ends: Ends = { more }
  const over = (end: () => void) => {
    if (ends.lost) return lose(run, ends.lost)
    if (ends.took !== undefined) lastly(run, { durationMs: ends.took })
    end()
  }
  return ending(
    () => inRun(run, of, () => work(ends)),
    work,
    () =>
      over(() => {
        const inbox = log && messages.get(log)
        if (inbox?.had.size && !inbox.did.size && !log?.getContext().outcome) mark(log!, 'skipped', 'DUPLICATE', 'It had been done already')
        run.done()
      }),
    (error) => over(() => run.failed(error, { last: !ends.more })),
  )
}

/** What a job throws to put itself back, which is no failure: `DelayedError`, `RateLimitError`. */
const PUTS_BACK = /^(?:Delayed|Waiting|WaitingChildren|RateLimit)Error$/
/** Longer than Redis takes to be back. */
const SAID_WITHIN = 60_000
/** One job of BullMQ. Its worker says how it ended, which its own code does not know: whether there is one more try, and whether its result was kept. */
function attemptJob<Result>(kind: string, job: BullJob, work: () => Result, of: unknown, integration?: string): Result {
  const { timestamp, processedOn, attemptsMade, attemptsStarted, opts } = job
  // After a try or a delay, nobody knows since when it was ready.
  const isFirst = !attemptsMade && (attemptsStarted ?? 1) <= 1 && !opts?.delay
  const run = beginJob(host, job, { name: kind, ...(isFirst && timestamp ? { readyAt: new Date(timestamp + Date.now() - (processedOn ?? Date.now())) } : {}) })
  say(logOf(run), { integration })
  const { queue: worker } = job as { queue?: object }
  const isFollowed = worker !== undefined && 'concurrency' in worker && !('add' in worker) && 'on' in worker
  if (isFollowed) quietly(() => followEnds(worker as Listens))
  const waitForEnd = () => void setTimeout(() => loseJob(job, 'its worker did not say so'), SAID_WITHIN).unref()
  return ending(
    () => inRun(run, of, work),
    work,
    () => (isFollowed ? waitForEnd() : endJob(job, () => run.done())),
    (error) => {
      const name = error instanceof Error ? error.name : ''
      if (PUTS_BACK.test(name) || (error as Error | undefined)?.message === 'bullmq:rateLimitExceeded') return endJob(job, () => run.later(name === 'Error' ? 'RateLimitError' : name))
      if (isFollowed) return waitForEnd()
      // Bull says nothing of it here. All that is sure is that nothing comes after the last one.
      failJob(job, error, typeof attemptsMade === 'number' && attemptsMade + 1 >= (opts?.attempts ?? 1) ? true : undefined)
    },
  )
}

/** Inside a `@VigieJob` method: say it did not run, and why. */
export function skipRun(code: string, why?: string) {
  mark(useLogger(), 'skipped', code, why)
}

/** Inside a `@VigieJob` method: say it will run again, and why. */
export function retryRun(code: string, why?: string) {
  mark(useLogger(), 'retry', code, why)
}

const isJob = (job: unknown): job is BullJob => typeof job === 'object' && job !== null && ('attemptsMade' in job || 'queueName' in job)

/** The mark that `@Cron`, `@Interval` and `@Timeout` of @nestjs/schedule leave on a method. */
export const isScheduled = (method: object) => metadataOf('SCHEDULER_TYPE', method) !== undefined
/** The methods that `@VigieJob` records already, and the names it gave them. */
export const names = new WeakMap<object, string>()

/**
 * Records every call of the method as one try of a job. On a BullMQ or Bull processor the job's
 * id, attempt, queue and wait come from the job itself.
 *
 * ```ts
 * @VigieJob('emails.send')
 * async process(job: Job) { … }
 * ```
 */
export function VigieJob(kind: string, info: Omit<RunInfo, 'kind'> = {}): MethodDecorator {
  return ((target: object, key: string | symbol, descriptor: TypedPropertyDescriptor<(...args: unknown[]) => unknown>) => {
    // The class of a processor stands for its job: `defineJob(SendInvoice, …)` is about this name.
    if (key === 'process') Object.defineProperty(target.constructor, KIND, { value: kind, configurable: true })
    const recorded = around(descriptor, (run, args) => {
      // A message of an outbox is one run already. This is a step of it.
      const log = executionStorage.getStore()
      if (!log || !messages.has(log)) {
        if (isJob(args[0])) return attemptJob(kind, args[0], run, target.constructor, info.integration)
        const { key: about, waitMs, integration, ...facts } = info
        return runOf(kind, { ...facts, about, ...(isScheduled(method) ? { id: randomUUID() } : {}) }, calls(() => {
          say(executionStorage.getStore(), { waitMs, integration })
          sayModule(trace.getActiveSpan(), target.constructor)
          return run()
        }, run))
      }
      quietly(() => info.integration && log.set({ task: { integration: info.integration } }))
      return inStep(kind, run)
    })
    // The one that a clock runs has no id of its own, as a job does.
    const method = recorded.value as object
    names.set(method, kind)
    return recorded
  }) as MethodDecorator
}

/** Every BullMQ processor of the app becomes a job in Vigie, by its class. One with `@VigieJob` keeps the name it was given. */
export function recordProcessor(processor: { name: string; prototype: { process?: (...args: unknown[]) => unknown } }) {
  if (Object.hasOwn(processor, KIND)) return
  const descriptor = Object.getOwnPropertyDescriptor(processor.prototype, 'process')
  if (!descriptor || typeof descriptor.value !== 'function') return
  Object.defineProperty(processor.prototype, 'process', around(descriptor, (run, [job]) => (isJob(job) ? attemptJob(processor.name, job, run, processor) : run())))
  Object.defineProperty(processor, KIND, { value: processor.name, configurable: true })
}
