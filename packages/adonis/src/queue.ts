import { tracingChannel } from 'node:diagnostics_channel'
import { enterOn, type Host, keyOf, lastly, logOf, payloadOf, quietly } from '@vigiejs/sdk/app'
import { executionStorage, host } from './execution.js'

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
  const vigie = host.carrier()
  if (vigie) for (const job of jobs) job.traceContext = { ...job.traceContext, vigie }
}

function noteQueued({ jobs, queue, delay, dedupOutcome, error }: Dispatch) {
  if (error || (dedupOutcome && dedupOutcome !== 'added')) return
  const now = Date.now()
  // When it was made, not now: a quick worker may have finished it already, and the last thing said of a job is where it stands.
  for (const { id, name, payload, createdAt: at = now } of jobs) host.queued({ name, id, queue, about: keyOf(name, payload), askedAt: new Date(at), ...(delay ? { readyAt: new Date(at + delay) } : {}) })
}

const running = new WeakMap<Execution, ReturnType<Host['run']>>()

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
  const { id, name, payload, attempts, createdAt, acquiredAt, traceContext } = execution.job
  const run = host.run({ name, id, attempt: attempts + 1, queue: execution.queue, about: keyOf(name, payload), from: traceContext?.vigie })
  running.set(execution, run)
  const wanted = payloadOf(name, payload)
  const waitMs = createdAt && Math.max(0, (acquiredAt ?? Date.now()) - createdAt)
  const log = logOf(run)
  log?.set({ task: { ...(createdAt ? { waitMs } : {}), ...(wanted ? { payload: wanted } : {}) } })
  return log
}
const enter = (channel: Parameters<typeof enterOn>[0], execution: Execution) => {
  const run = running.get(execution)
  if (run) enterOn(channel, run)
}

function end(execution: Execution) {
  const run = running.get(execution)
  if (!run) return
  running.delete(execution)
  const { error, status, nextRetryAt } = execution
  if (!error) return run.done()
  if (nextRetryAt) lastly(run, { task: { retryAt: nextRetryAt.toISOString() } })
  run.failed(error, { last: status !== 'retrying' })
}
