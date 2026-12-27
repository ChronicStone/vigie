import { context, SpanKind, trace, type Context } from '@opentelemetry/api'
import { carrier, isOurs, KIND } from '@vigiejs/sdk/app'
import { tracer } from './execution.js'
import { metadataOf } from './around.js'
import { keyOf } from './definitions.js'

type Job = { id?: unknown; data?: unknown; delay?: unknown; timestamp?: unknown }
type Queue = { name: string; add: (...args: never[]) => Promise<Job>; addBulk: (...args: never[]) => Promise<Job[]>; getJobSchedulers?: () => Promise<{ every?: number | string; pattern?: string; tz?: string }[]> }
/** A queue of the app, and what its jobs are called in Vigie. */
export type Known = { queue: Queue; kind: string }

/** A queue counts its jobs 1, 2, 3, and so does the next one. The name of the queue tells them apart. */
export const jobId = (id: unknown, queue: string | undefined) => (id === undefined || id === null ? undefined : /^\d+$/.test(String(id)) && queue ? `${queue}:${String(id)}` : String(id))

/** The mark that `@Processor` of @nestjs/bullmq leaves on a class: the queue it works on. */
const queueOf = (metatype: object) => metadataOf('bullmq:processor_metadata', metatype) as { name?: string } | undefined
export const isProcessor = (metatype: object) => Boolean(queueOf(metatype))

const isQueue = (instance: unknown): instance is Queue => {
  const queue = instance as Partial<Queue> | null | undefined
  return typeof queue === 'object' && typeof queue?.name === 'string' && typeof queue.add === 'function' && typeof queue.addBulk === 'function'
}

/** One job that now waits in a queue. */
export type Recorded = { id: string; kind: string; queue?: string; key?: string; runAt?: Date; at: number }
/** A span keeps 128 events, and forgets the first ones. */
const ON_ONE_SPAN = 100

/** Says on the request, or on the job, that it put these in a queue. So each one knows who asked for it, and since when it waits. */
export function sayRecorded(jobs: readonly Recorded[], /** Names the span when there is none to write on. */ from: string, within: Context = context.active()) {
  if (!isOurs()) return
  const active = trace.getSpan(within)
  for (let first = 0; first < jobs.length; first += ON_ONE_SPAN) {
    // Outside a request, or after it was answered, there is no span to write on.
    const span = active?.isRecording() && jobs.length <= ON_ONE_SPAN ? active : tracer().startSpan(from, { kind: SpanKind.PRODUCER, startTime: jobs[first].at }, within)
    for (const { id, kind, queue, key, runAt, at } of jobs.slice(first, first + ON_ONE_SPAN))
      span.addEvent('task.recorded', { 'task.id': id, 'task.kind': kind, ...(queue ? { 'task.queue': queue } : {}), ...(key ? { 'task.key': key } : {}), ...(runAt ? { 'task.runAt': runAt.toISOString() } : {}) }, at)
    // It may be said later than it was. Its place in the trace is when the job entered the queue.
    if (span !== active) span.end(jobs[first].at)
  }
}

function note(kind: string, queue: string, jobs: Job[], before: number) {
  const recorded = jobs.flatMap(({ id, data, delay, timestamp }): Recorded[] => {
    const task = jobId(id, queue)
    if (!task) return []
    // When it was made, not now: a quick worker may have finished it already, and the last thing said of a job is where it stands.
    const at = typeof timestamp === 'number' ? timestamp : before
    return [{ id: task, kind, queue, key: keyOf(kind, data), runAt: typeof delay === 'number' && delay > 0 ? new Date(at + delay) : undefined, at }]
  })
  sayRecorded(recorded, `${queue} add`)
}

type Options = { telemetry?: { metadata?: string } } | undefined
/** Who asks for a job, and for which customer, goes with it in the place that BullMQ keeps for its telemetry. An app that has its own there keeps it. */
function carrying(options: Options): Options {
  const metadata = options?.telemetry?.metadata ? undefined : carrier()
  return metadata ? { ...options, telemetry: { ...options?.telemetry, metadata } } : options
}

const watched = new WeakSet<object>()
/** From now on, what these queues are given is noted. `providers` are all those of the app: its processors say what each queue does. */
export function watchQueues(providers: Iterable<{ metatype?: unknown; instance?: unknown }>): Known[] {
  const kinds = new Map<string, string>()
  // A queue is there twice when it also goes by another name.
  const queues = new Set<Queue>()
  for (const { metatype, instance } of providers) {
    if (typeof metatype === 'function') {
      const queue = queueOf(metatype)
      if (queue) kinds.set(queue.name ?? 'default', (metatype as { [KIND]?: string })[KIND] ?? metatype.name)
    }
    if (isQueue(instance)) queues.add(instance)
  }
  for (const queue of queues) {
    if (watched.has(queue)) continue
    watched.add(queue)
    const { add, addBulk, name } = queue
    // A worker that is an app of its own is not known here: its queue then stands for it.
    const said = (jobs: Job[], before: number) => {
      try {
        note(kinds.get(name) ?? name, name, jobs, before)
      } catch {}
    }
    queue.add = async function (...args) {
      const before = Date.now()
      const [title, data, options] = args as unknown as [unknown, unknown, Options]
      const job = await add.apply(this, [title, data, carrying(options)] as never)
      said([job], before)
      return job
    }
    queue.addBulk = async function (...args) {
      const before = Date.now()
      const [all, ...more] = args as unknown as [{ opts?: Options }[], ...unknown[]]
      const jobs = await addBulk.apply(this, [all.map((one) => ({ ...one, opts: carrying(one.opts) })), ...more] as never)
      said(jobs, before)
      return jobs
    }
  }
  return [...queues].map((queue) => ({ queue, kind: kinds.get(queue.name) ?? queue.name }))
}
