import { jobId, keyOf, KIND, quietly } from '@vigiejs/sdk/app'
import { metadataOf } from './around.js'
import { host } from './execution.js'

type Job = { id?: unknown; data?: unknown; delay?: unknown; timestamp?: unknown }
type Queue = { name: string; add: (...args: never[]) => Promise<Job>; addBulk: (...args: never[]) => Promise<Job[]>; getJobSchedulers?: () => Promise<{ every?: number | string; pattern?: string; tz?: string }[]> }
/** A queue of the app, and what its jobs are called in Vigie. */
export type Known = { queue: Queue; kind: string }

/** The mark that `@Processor` of @nestjs/bullmq leaves on a class: the queue it works on. */
const queueOf = (metatype: object) => metadataOf('bullmq:processor_metadata', metatype) as { name?: string } | undefined
export const isProcessor = (metatype: object) => Boolean(queueOf(metatype))

const isQueue = (instance: unknown): instance is Queue => {
  const queue = instance as Partial<Queue> | null | undefined
  return typeof queue === 'object' && typeof queue?.name === 'string' && typeof queue.add === 'function' && typeof queue.addBulk === 'function'
}

function note(kind: string, queue: string, jobs: Job[], before: number) {
  for (const { id: own, data, delay, timestamp } of jobs) {
    const id = jobId(own, queue)
    // When it was made, not now: a quick worker may have finished it already, and the last thing said of a job is where it stands.
    const at = typeof timestamp === 'number' ? timestamp : before
    if (id) host.queued({ name: kind, id, queue, about: keyOf(kind, data), askedAt: new Date(at), ...(typeof delay === 'number' && delay > 0 ? { readyAt: new Date(at + delay) } : {}) })
  }
}

type Options = { telemetry?: { metadata?: string } } | undefined
/** Who asks for a job, and for which customer, goes with it in the place that BullMQ keeps for its telemetry. An app that has its own there keeps it. */
function carrying(options: Options): Options {
  const metadata = options?.telemetry?.metadata ? undefined : host.carrier()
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
    const said = (jobs: Job[], before: number) => quietly(() => note(kinds.get(name) ?? name, name, jobs, before))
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
