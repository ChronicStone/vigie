import { tracingChannel } from 'node:diagnostics_channel'
import { SpanStatusCode, trace, type Span } from '@opentelemetry/api'
import { createLogger, type AuditableLogger } from 'evlog'
import { carrier, closed, opened, quietly } from '@vigiejs/sdk/app'
import { errorOf, keyOf, payloadOf } from './definitions.js'
import { executionStorage, getActiveTraceContext } from './execution.js'
import { automatic, begins, enterSpan, sayRecorded } from './runs.js'

/** What @adonisjs/queue says while a job runs, on a channel of Node itself, so the package is not needed here. */
type Execution = {
  job: { id: string; name: string; payload: unknown; attempts: number; createdAt?: number; acquiredAt?: number; traceContext?: Carried }
  queue: string
  status?: 'completed' | 'failed' | 'retrying'
  error?: Error
  nextRetryAt?: Date
}

/** The place the queue keeps for whoever follows it: it is written with the job, and is there again at each try. */
type Carried = Record<string, string>

/** What it says when jobs are put in a queue. `dedupOutcome` is there when one like it was waiting already. */
type Dispatch = { jobs: { id: string; name: string; payload?: unknown; createdAt?: number; traceContext?: Carried }[]; queue: string; delay?: number; dedupOutcome?: string; error?: Error }

/** Who asks for these jobs, and for which customer, goes with them: another process will run them, maybe tomorrow. */
function carry({ jobs }: Dispatch) {
  const vigie = carrier()
  if (vigie) for (const job of jobs) job.traceContext = { ...job.traceContext, vigie }
}

function noteQueued({ jobs, queue, delay, dedupOutcome, error }: Dispatch) {
  if (error || (dedupOutcome && dedupOutcome !== 'added')) return
  const now = Date.now()
  // When it was made, not now: a quick worker may have finished it already, and the last thing said of a job is where it stands.
  sayRecorded(jobs.map(({ id, name, payload, createdAt: at = now }) => ({ id, kind: name, queue, key: keyOf(name, payload), at, ...(delay ? { runAt: new Date(at + delay) } : {}) })), `${queue} dispatch`)
}

const running = new WeakMap<Execution, { log: AuditableLogger; started: number; span?: Span }>()

/**
 * Every run of a job becomes one wide event: what it was, how long it waited and took, how it ended.
 * An error thrown in a listener of a channel ends the whole worker, with every other job it holds. So nothing here throws.
 */
export function recordQueue() {
  const dispatch = tracingChannel<Dispatch, Dispatch>('boringqueue.job.dispatch')
  dispatch.start.subscribe((message) => quietly(() => carry(message as Dispatch)))
  dispatch.asyncEnd.subscribe((message) => quietly(() => noteQueued(message as Dispatch)))
  const channel = tracingChannel<Execution, Execution>('boringqueue.job.execute')
  channel.start.bindStore(executionStorage as never, (execution: Execution) => (quietly(() => begin(execution)) ?? executionStorage.getStore()) as never)
  channel.start.subscribe((message) => quietly(() => enter(channel, message as Execution)))
  channel.asyncEnd.subscribe((message) => quietly(() => end(message as Execution)))
}

function begin(execution: Execution) {
  const { id, name, payload, attempts, createdAt, acquiredAt } = execution.job
  const wanted = payloadOf(name, payload)
  const key = keyOf(name, payload)
  const log = createLogger({
    operation: name,
    task: { kind: name, id, attempt: attempts + 1, queue: execution.queue, ...(key ? { key } : {}), ...(createdAt ? { waitMs: Math.max(0, (acquiredAt ?? Date.now()) - createdAt) } : {}), ...(wanted ? { payload: wanted } : {}) },
  })
  running.set(execution, { log, started: performance.now() })
  opened(log, execution.job.traceContext?.vigie)
  automatic.add(log)
  return log
}

/** An app that traces its queue has a span for the run already. */
function enter(channel: Parameters<typeof enterSpan>[0], execution: Execution) {
  const run = running.get(execution)
  if (!run) return
  const { id, name: kind, payload, attempts } = execution.job
  if (!trace.getActiveSpan()) run.span = enterSpan(channel, `task ${kind}`, { 'task.id': id, 'task.kind': kind, 'task.attempt': attempts + 1, 'task.queue': execution.queue }).span
  run.log.set(getActiveTraceContext())
  begins({ kind, id, attempt: attempts + 1, key: keyOf(kind, payload) })
}

function end(execution: Execution) {
  const run = running.get(execution)
  if (!run) return
  running.delete(execution)
  const { log, started, span } = run
  const { error, status, nextRetryAt } = execution
  log.set({ durationMs: Math.round(performance.now() - started) })
  if (error) {
    log.error(error)
    const code = 'code' in error && typeof error.code === 'string' ? error.code : (errorOf(error)?.name ?? error.name)
    log.set({
      error: { ...errorOf(error) },
      outcome: 'failed',
      reason: code,
      taskOutcome: { type: status === 'retrying' ? 'RETRY' : 'FAILED', code, reason: error.message },
      ...(nextRetryAt ? { task: { retryAt: nextRetryAt.toISOString() } } : {}),
    })
  } else if (!log.getContext().outcome) log.set({ outcome: 'succeeded' })
  if (error) span?.setStatus({ code: SpanStatusCode.ERROR, message: error.message })
  closed(log)
  log.emit()
  span?.end()
}
