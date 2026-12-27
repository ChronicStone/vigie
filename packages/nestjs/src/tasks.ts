import { SpanKind, SpanStatusCode } from '@opentelemetry/api'
import { createLogger, type AuditableLogger } from 'evlog'
import { randomUUID } from 'node:crypto'
import { closed, KIND, opened, quietly } from '@vigiejs/sdk/app'
import { around, metadataOf } from './around.js'
import { errorOf, keyOf, payloadOf } from './definitions.js'
import { executionStorage, getActiveTraceContext, runWithEvent, tracer, useLogger } from './execution.js'
import { moduleOf } from './modules.js'
import { jobId } from './queued.js'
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

type Tools = { log: AuditableLogger; skip: (code: string, why?: string) => void; retry: (code: string, why?: string) => void }

const errorCode = (error: unknown) => {
  if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string') return error.code
  return error instanceof Error ? error.name : 'Error'
}

/** What a run turned out to be, when only the queue knows: tried again, how long it took, or `lost`, its result not kept and why. */
export type Ends = { more?: boolean; took?: number; lost?: string }
/** The runs that are a message of an outbox: the consumers that did it, and those whose inbox had it already. */
export const messages = new WeakMap<AuditableLogger, { did: Set<string>; had: Set<string> }>()

const marks = new WeakMap<AuditableLogger, (outcome: RunOutcome, code: string, why?: string) => void>()

/**
 * Wraps one try of a job in an event, which Jobs shows.
 * Throwing marks it failed. Call `skip(reason)` or `retry(reason)` to say so instead.
 */
export function runJob<Result>(info: RunInfo, run: (tools: Tools) => Result | Promise<Result>) {
  const event: Record<string, unknown> = {
    operation: info.kind,
    task: { kind: info.kind, id: info.id, key: info.key, attempt: info.attempt, queue: info.queue, waitMs: info.waitMs, integration: info.integration },
  }
  begins(info)
  return runWithEvent(event, async (log) => {
    let outcome: RunOutcome = 'succeeded'
    const mark = (next: RunOutcome, code: string, why?: string) => {
      outcome = next
      log.set({ taskOutcome: { type: next.toUpperCase(), code, ...(why ? { reason: why } : {}) } })
    }
    marks.set(log, mark)
    try {
      const result = await run({ log, skip: (code, why) => mark('skipped', code, why), retry: (code, why) => mark('retry', code, why) })
      log.set({ outcome })
      return result
    } catch (error) {
      log.set({ outcome: 'failed', reason: errorCode(error), taskOutcome: { type: 'FAILED', code: errorCode(error) } })
      throw error
    }
  })
}

type Attempt = RunInfo & { more?: boolean; /** What its queue kept of who asked for it, and for which customer. */ carrier?: unknown }

/**
 * One attempt around a method that may or may not be async. A sync method stays sync: it returns its
 * own value, and the event is sent before it returns. A promise is awaited for the outcome only.
 */
export function attempt<Result>(info: Attempt, run: (ends: Ends) => Result, of?: unknown): Result {
  const module = moduleOf(of)
  // A worker has no span of its own. With one, the queries and steps of the run are found from its page.
  return tracer().startActiveSpan(info.kind, { kind: SpanKind.CONSUMER, attributes: { 'task.kind': info.kind, ...(info.id ? { 'task.id': info.id } : {}), ...(module ? { 'vigie.module': module } : {}) } }, (span) =>
    record(info, run, (error) => {
      if (error !== undefined) span.setStatus({ code: SpanStatusCode.ERROR, message: error instanceof Error ? error.message : String(error) })
      span.end()
    }),
  )
}

/** Said when the work begins: a worker that stops in the middle of it sends nothing more, and this is how one knows what it had in its hands. */
const begins = ({ kind, id, attempt, key }: RunInfo) => void quietly(() => id && createLogger({ operation: `task.${kind}`, action: 'task.started', message: `${kind} started`, task: { id, attempt, key }, ...getActiveTraceContext() }).emit())

function record<Result>({ more, carrier, ...info }: Attempt, run: (ends: Ends) => Result, ended: (error?: unknown) => void): Result {
  begins(info)
  const ends: Ends = { more }
  const log = createLogger({ operation: info.kind, task: { ...info }, ...getActiveTraceContext() })
  opened(log, carrier)
  const started = performance.now()
  let outcome: RunOutcome = 'succeeded'
  marks.set(log, (next, code, why) => {
    outcome = next
    log.set({ taskOutcome: { type: next.toUpperCase(), code, ...(why ? { reason: why } : {}) } })
  })
  const end = (error?: unknown) => {
    quietly(() => tell(error))
    quietly(() => ended(error))
  }
  const tell = (error?: unknown) => {
    if (ends.lost) return lose(log, info, ends.lost)
    const inbox = messages.get(log)
    if (error === undefined && outcome === 'succeeded' && inbox?.had.size && !inbox.did.size) marks.get(log)?.('skipped', 'DUPLICATE', 'It had been done already')
    if (error !== undefined) {
      log.error(error instanceof Error ? error : new Error(String(error)))
      const known = errorOf(error)
      log.set({ ...(known ? { error: known } : {}), outcome: 'failed', reason: errorCode(error), taskOutcome: { type: ends.more ? 'RETRY' : 'FAILED', code: errorCode(error), ...(error instanceof Error ? { reason: error.message } : {}) } })
    } else log.set({ outcome })
    closed(log)
    const { took = Math.round(performance.now() - started) } = ends
    log.emit({ _durationMs: took })
  }
  return executionStorage.run(log, () => {
    let result: Result
    try {
      result = run(ends)
    } catch (error) {
      end(error)
      throw error
    }
    if (result && typeof (result as { then?: unknown }).then === 'function') {
      return (result as unknown as Promise<unknown>).then(
        (value) => (end(), value),
        (error: unknown) => {
          end(error)
          throw error
        },
      ) as Result
    }
    end()
    return result
  })
}

/**
 * Another worker has it, or the queue could not write down how it went. What becomes of it is said elsewhere, maybe already:
 * one more end here would open it again. So this is a line, and not the end of a try.
 */
function lose(log: AuditableLogger, { kind, id }: RunInfo, why: string) {
  const { task: _, ...rest } = log.getContext()
  const line = createLogger({ ...rest, action: 'task.lost', message: `${kind} ended and its result was not kept: ${why}`, lost: { task: id } })
  line.setLevel('warn')
  line.emit()
}

/** Inside a `@VigieJob` method: say it did not run, and why. */
export function skipRun(code: string, why?: string) {
  marks.get(useLogger())?.('skipped', code, why)
}

/** Inside a `@VigieJob` method: say it will run again, and why. */
export function retryRun(code: string, why?: string) {
  marks.get(useLogger())?.('retry', code, why)
}

type JobLike = { data?: unknown; name?: unknown; opts?: { attempts?: unknown; telemetry?: { metadata?: unknown } }; id?: unknown; attemptsMade?: unknown; queueName?: unknown; queue?: { name?: unknown }; timestamp?: unknown; processedOn?: unknown }

/** What a BullMQ or Bull job already says about itself, so the decorator needs nothing else. */
function fromJob(kind: string, job: unknown): Partial<Attempt> & { payload?: Record<string, unknown> } {
  if (!job || typeof job !== 'object') return {}
  const j = job as JobLike
  const looksLikeJob = 'attemptsMade' in j || 'queueName' in j
  if (!looksLikeJob) return {}
  const payload = payloadOf(kind, j.data)
  const queue = typeof j.queueName === 'string' ? j.queueName : typeof j.queue?.name === 'string' ? j.queue.name : undefined
  const id = jobId(j.id, queue)
  const started = typeof j.processedOn === 'number' ? j.processedOn : Date.now()
  return {
    id,
    attempt: typeof j.attemptsMade === 'number' ? j.attemptsMade + 1 : undefined,
    queue,
    waitMs: typeof j.timestamp === 'number' ? Math.max(0, started - j.timestamp) : undefined,
    ...(payload ? { payload } : {}),
    key: keyOf(kind, j.data),
    carrier: j.opts?.telemetry?.metadata,
    // BullMQ tries again until it has tried as many times as it was told.
    more: typeof j.attemptsMade === 'number' && typeof j.opts?.attempts === 'number' && j.attemptsMade + 1 < j.opts.attempts,
  }
}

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
    // The class of a processor stands for its job: `vigie.job(SendInvoice, …)` is about this name.
    if (key === 'process') Object.defineProperty(target.constructor, KIND, { value: kind, configurable: true })
    const recorded = around(descriptor, (run, args) => {
      // A message of an outbox is one run already. This is a step of it.
      const log = executionStorage.getStore()
      if (!log || !messages.has(log)) return attempt({ kind, ...info, ...(isScheduled(method) ? { id: randomUUID() } : fromJob(kind, args[0])) }, run, target.constructor)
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
  Object.defineProperty(processor.prototype, 'process', around(descriptor, (run, args) => attempt({ kind: processor.name, ...fromJob(processor.name, args[0]) }, run, processor)))
  Object.defineProperty(processor, KIND, { value: processor.name, configurable: true })
}
