import { randomUUID } from 'node:crypto'
import { context, ROOT_CONTEXT } from '@opentelemetry/api'
import { calls, type ClockNow, isRead, quietly, sendUnprinted, standsLike, unsent } from '@vigiejs/sdk/app'
import { around, metadataOf } from './around.js'
import { unseen } from './execution.js'
import { type Known } from './queued.js'
import { attempt, isScheduled, names } from './tasks.js'

/** What `@Cron` and `@Interval` of @nestjs/schedule leave on a method. The package is not needed here. */
type Cron = { cronTime?: unknown; timeZone?: string; utcOffset?: unknown; disabled?: boolean }
type Job = { cronTime?: { source?: unknown; timeZone?: string }; _callbacks?: ((...args: unknown[]) => unknown)[] }
type Registry = { addCronJob: (name: string, job: Job) => void; getCronJobs: () => Map<string, Job> }
/** Those of `@Cron`, by the name they have in the registry. */
type Orchestrator = { cronJobs: Record<string, unknown> }
type Explorer = { moduleOptions?: { cronJobs?: boolean; intervals?: boolean } }
type Provider = { metatype?: unknown; instance?: unknown }

/** When it runs, in the words of Vigie. One that has none, a date or an odd rule on its seconds, is still seen each time it runs. */
export function clockOf(kind: string, { cronTime, timeZone, utcOffset, disabled }: Cron): ClockNow[] {
  if (disabled || typeof cronTime !== 'string' || typeof utcOffset === 'number') return []
  const fields = cronTime.trim().split(/\s+/)
  if (fields.length < 5) return []
  const [seconds, ...rest] = fields.length === 6 ? fields : ['0', ...fields]
  if (/^\d+$/.test(seconds)) return [{ kind, cron: rest.join(' '), timezone: timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone }]
  const step = /^\*(?:\/(\d+))?$/.exec(seconds)
  return step && rest.every((field) => field === '*') ? [{ kind, every: Number(step[1] ?? 1) * 1000 }] : []
}

/** One run, in a trace of its own: a job made in a request would carry that request with it for ever. */
const fired = (kind: string, run: () => unknown, of?: unknown) => context.with(ROOT_CONTEXT, () => attempt({ kind, id: randomUUID() }, run, of))

/** The methods recorded here, and what each was: a class that extends another has runs of its own. */
const plain = new WeakMap<object, object>()
export type Scheduled = { kind: string; method: object }
/** Every `@Cron`, `@Interval` and `@Timeout` of this class becomes a job in Vigie, as `Reports.nightly`. One with `@VigieJob` keeps the name it was given. */
export function recordSchedules(metatype: { name: string; prototype?: object }): Scheduled[] {
  const found = new Map<string, Scheduled>()
  // From the class itself up: a method that a class replaced is the one that runs.
  for (let from = metatype.prototype; from && from !== Object.prototype; from = Object.getPrototypeOf(from) as object | undefined)
    for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(from))) {
      if (typeof descriptor.value !== 'function' || !isScheduled(descriptor.value) || found.has(key)) continue
      let method = descriptor.value as object
      const kind = names.get(method) ?? `${metatype.name}.${key}`
      if (!names.has(method) && !(plain.has(method) && from === metatype.prototype)) {
        const recorded = around({ ...descriptor, value: plain.get(method) ?? method }, (run) => fired(kind, run, metatype))
        plain.set(recorded.value as object, plain.get(method) ?? method)
        method = recorded.value as object
        Object.defineProperty(metatype.prototype, key, recorded)
      }
      found.set(key, { kind, method })
    }
  return [...found.values()]
}

const partOf = <Part>(providers: readonly Provider[], name: string) => providers.find(({ instance }) => (instance as object | null | undefined)?.constructor?.name === name)?.instance as Part | undefined

const orchestrators = new WeakMap<Registry, Orchestrator>()
/** Made by the app while it runs, and not by `@Cron`, whose method says it. */
const isMade = (registry: Registry, name: string) => !(name in (orchestrators.get(registry)?.cronJobs ?? {}))

/** Those that the app makes while it runs, `registry.addCronJob('sync', job)`, are named as the app named them. What they do is followed, and not the tick, which waits for nothing and keeps the errors for itself. */
export function recordRegistry({ prototype }: { prototype: Registry }) {
  const { addCronJob } = prototype
  if (watched.has(addCronJob)) return
  prototype.addCronJob = function (name, job) {
    const made = () => isMade(this, name)
    quietly(() => (job._callbacks = job._callbacks?.map((does) => function (this: unknown, ...args) {
      return made() ? fired(name, calls(() => does.apply(this, args), does)) : does.apply(this, args)
    })))
    addCronJob.call(this, name, job)
  }
  watched.add(prototype.addCronJob)
}
const watched = new WeakSet<object>()

const MINUTE = 60_000
let saying: ReturnType<typeof setInterval> | undefined
/** From now on, Vigie knows when each of these should run, and so when one did not. Said once a minute, as every queue says how it stands. */
export function watchSchedules(providers: readonly Provider[], scheduled: readonly Scheduled[], queues: readonly Known[]) {
  const registry = partOf<Registry>(providers, 'SchedulerRegistry')
  // An app can have the methods and leave them to another one to run.
  const { cronJobs, intervals } = partOf<Explorer>(providers, 'ScheduleExplorer')?.moduleOptions ?? {}
  const orchestrator = partOf<Orchestrator>(providers, 'SchedulerOrchestrator')
  if (registry && orchestrator) orchestrators.set(registry, orchestrator)
  const fixed = scheduled.flatMap(({ kind, method }): ClockNow[] => {
    const every = (metadataOf('SCHEDULE_INTERVAL_OPTIONS', method) as { timeout?: number } | undefined)?.timeout
    if (every) return intervals ? [{ kind, every }] : []
    return cronJobs ? clockOf(kind, (metadataOf('SCHEDULE_CRON_OPTIONS', method) as Cron | undefined) ?? {}) : []
  })
  if (!registry && !queues.length) return
  let asking = false
  const say = async () => {
    // Redis may be away, and then a question waits until it is back.
    if (asking || !isRead()) return
    asking = true
    try {
      const made = [...(registry?.getCronJobs() ?? [])].flatMap(([name, { cronTime }]) => (isMade(registry!, name) ? clockOf(name, { cronTime: cronTime?.source, timeZone: cronTime?.timeZone }) : []))
      const clocks = [...fixed, ...made, ...(await unseen(() => Promise.all(queues.map(ofQueue)))).flat()]
      if (clocks.length) quietly(() => sendUnprinted(standsLike({ kinds: [], clocks })))
    } catch (error) {
      unsent(error, 'What the schedules and the queues say of themselves could not be read')
    } finally {
      asking = false
    }
  }
  clearInterval(saying)
  saying = setInterval(() => void say(), MINUTE).unref()
  void say()
}
export const forgetSchedules = () => clearInterval(saying)

/** The job schedulers of BullMQ. Two on one queue are runs of one kind, and neither can be told missing. */
async function ofQueue({ queue, kind }: Known): Promise<ClockNow[]> {
  const [only, ...others] = (await queue.getJobSchedulers?.()) ?? []
  if (!only || others.length) return []
  return only.every ? [{ kind, every: Number(only.every) }] : clockOf(kind, { cronTime: only.pattern, timeZone: only.tz })
}
