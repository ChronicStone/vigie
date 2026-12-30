import { AsyncLocalStorage } from 'node:async_hooks'
import { tracingChannel } from 'node:diagnostics_channel'
import { context, createContextKey, trace, type Context, type Span } from '@opentelemetry/api'
import type { ApplicationService } from '@adonisjs/core/types'
import { acted, delivered, type DeliveryNow, enterOn, fromEnv, gather, giveStep, type Host, isHeard, isRead, keyOf, lastly, logOf, lose, missedBeat, openOwn, outageOf, payloadOf, quietly, ranOut, received, sendLine, sendUnprinted, standsLike, stepOf, switched, type Turn, type Turned, unsent, whyOf, wordsOf } from '@vigiejs/sdk/app'
import type { VigieConfig } from './define_config.js'
import { executionStorage, getActiveTraceContext, host, note } from './execution.js'
import { CAN } from './press.js'
import { open } from './runs.js'

/** What adonis-outbox says on channels of Node itself, so the package is not needed here. */
type Task = { id: string; kind: string; key: string; payload: unknown; standing: boolean; subjectType: string | null; subjectId: string | null; runAt: Date; attempts: number; runs: number; consecutiveFailures: number; causedBy: string | null; workerId: string | null; /** What the app wrote there, or the trace of who recorded it. */ traceId?: string | null }
type Outcome = { type: string; code?: string; reason?: string; error?: string }
type Next = { state: string; runAt?: Date }
type Execution = { task: Task; workerId: string; outcome?: Outcome; error?: unknown }
type Settlement = { task: Task; /** Null: the attempt was no longer its own, and nothing was written. */ next?: Next | null }
type Asked = { kind: string; key: string; payload?: unknown; runAt?: Date; subject?: { type: string; id: string } }
type Records = { records: readonly Asked[]; transactional: boolean; recorded?: readonly { id: string; kind: string; key: string; created: boolean }[] }
type Outbox = { getTask: (id: string) => Promise<unknown> }
type Reclaimed = { expired: readonly Task[]; failedTasks: readonly Task[] }

/** What it is about, in the words of the definitions, or in those of the outbox. A key can be the address of a person. */
function aboutOf(task: { kind: string; key: string; payload?: unknown }, subject?: { type: string | null; id: string | null } | null) {
  const key = keyOf(task.kind, task.payload) ?? (subject?.type && subject.id ? `${subject.type}:${subject.id}` : task.key)
  return key === task.kind || key.includes('@') ? undefined : key
}
/** A task with a clock keeps its id for ever. Each tick is a run of its own, with its retries. */
const runOf = ({ id, kind, standing, attempts, runs, consecutiveFailures }: Task) => ({
  id: standing ? `${id}:${runs - consecutiveFailures}` : id,
  kind,
  run: runs,
  attempt: (standing ? consecutiveFailures : attempts) + 1,
})

// ── Recorded ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The queries of Vigie itself are nobody's work. */
const unseen = <T>(run: () => T) => context.with(context.active().setValue(createContextKey('OpenTelemetry SDK Context Key SUPPRESS_TRACING'), true), run)
const asked = new WeakMap<Records, { at: number; within: Context }>()

/**
 * A task written in a transaction of the app exists once that commits, which the package does not say. Nothing is said of
 * it until it is found there, or a worker here has it. One that was rolled back is never found, and never said.
 */
type Recorded = Parameters<Host['queued']>[0]
type Unsure = { tasks: Recorded[]; within: Context }
const unsure = new Map<string, Unsure>()
const LOOK_AFTER = [1_000, 5_000, 30_000, 120_000, 600_000]
/** What waits for its commit here. Past that, a task is known when its run begins. */
const MOST = 1_000

function say(one: Unsure) {
  for (const { id } of one.tasks) unsure.delete(id)
  sayRecorded(one)
}
/** On the request that recorded them, which may be over by now. */
const sayRecorded = ({ tasks, within }: Unsure) => context.with(within, () => tasks.forEach((task) => host.queued(task)))

async function look(app: ApplicationService, one: Unsure) {
  const { id } = one.tasks[0]!
  try {
    const outbox = (await app.container.make('outbox' as never)) as Outbox
    await unseen(() => outbox.getTask(id))
  } catch (error) {
    return unsent(error, 'The jobs that were recorded could not be read again')
  }
  if (unsure.has(id)) say(one)
}

function lookLater(app: ApplicationService, one: Unsure, after = 0) {
  const { id } = one.tasks[0]!
  const wait = LOOK_AFTER[after]
  if (wait === undefined) return one.tasks.forEach((task) => unsure.delete(task.id))
  setTimeout(() => {
    if (unsure.has(id)) void look(app, one).then(() => unsure.has(id) && lookLater(app, one, after + 1))
  }, wait).unref()
}

/** The last time to know what was committed, before the app closes its database. */
export const lookOnce = (app: ApplicationService) => Promise.all([...new Set(unsure.values())].map((one) => look(app, one)))

function noteRecorded(app: ApplicationService, message: Records) {
  const before = asked.get(message)
  // Whether it was committed is asked of the database, and only for Vigie.
  if (!before || !message.recorded || !isRead()) return
  // One that was merged into a task that waits already is not a new one.
  const tasks = message.recorded.filter(({ created }) => created).map(({ id, kind, key }): Recorded => {
    const record = message.records.find((one) => one.kind === kind && one.key === key)
    const runAt = record?.runAt && record.runAt.getTime() > before.at ? record.runAt : undefined
    // Written on its own it may be done already, so it counts from when it was asked. In a transaction nobody has it yet.
    return { id, name: kind, about: aboutOf({ kind, key, payload: record?.payload }, record?.subject), readyAt: runAt, askedAt: new Date(message.transactional ? Date.now() : before.at) }
  })
  if (!tasks.length) return
  const one = { tasks, within: before.within }
  if (!message.transactional) return sayRecorded(one)
  if (unsure.size + tasks.length > MOST) return
  for (const { id } of tasks) unsure.set(id, one)
  lookLater(app, one)
}

// ── Run ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

const isTrace = (text: string | null | undefined) => /^[0-9a-f]{32}$/.test(text ?? '')
const traceNow = () => (JSON.parse(host.carrier() ?? '{}') as { trace?: string }).trace
/** A task keeps the trace of the request that recorded it, unless the app already keeps something else there. */
function keepTrace(service: { config?: { telemetry?: { getCorrelationId?: () => string | null } } }) {
  const telemetry = service.config?.telemetry
  const own = telemetry?.getCorrelationId
  if (own) telemetry.getCorrelationId = () => own.call(telemetry) ?? traceNow() ?? null
}

type Run = ReturnType<Host['run']>
const running = new WeakMap<Execution, Run>()
const byTask = new WeakMap<Task, Run>()
const settled = new WeakMap<Task, Next | null>()
/** The app may run it in an event of its own, so which one is going on is kept apart. */
const executing = new AsyncLocalStorage<Execution>()
const threw = new WeakMap<Execution, Error>()

type Clean = (error: unknown) => Error
const FRAME = /^\s+at .*(?:\d+|native|<anonymous>)\)?$/
/**
 * An error as `sanitizeError` of the app leaves it. An app that takes something out of the message seldom thinks of the
 * stack, which begins with the message as it was, or of the cause. So of the stack only the places are kept, and each cause
 * is cleaned as the error is.
 */
function cleaned(raw: Error, clean: Clean, deep = 0): Error | undefined {
  const [before, cause] = [raw.message, raw.cause]
  const error = clean(raw)
  if (!(error instanceof Error)) return undefined
  const { name, message, stack = '' } = error
  const places = [before, message].reduce((left, said) => (said && left.includes(said) ? left.slice(left.indexOf(said) + said.length) : left), stack)
  const under = cause instanceof Error && error.cause !== undefined && deep < 5 ? cleaned(cause, clean, deep + 1) : undefined
  const own = (value: unknown) => ({ value, enumerable: false })
  // The rest of it, its class and what the definitions of the app read there, stays the one of the app.
  return Object.create(error, { message: own(message), stack: own([`${name}: ${message}`, ...places.split('\n').filter((line) => FRAME.test(line))].join('\n')), cause: own(under) })
}

type Thrown = { config: { telemetry: { sanitizeError: Clean } } }
type Judges = { failedRun?: (this: Thrown, input: { error: unknown }) => unknown }
const judged = new WeakSet<object>()
/** The channel says the message of what a handler threw. Its class, its stack and its code are known to the worker alone, once the app has taken out of it what it wants out. */
function hearThrown(worker: object) {
  let held: object | null = worker
  while (held && !Object.hasOwn(held, 'failedRun')) held = Object.getPrototypeOf(held)
  const { failedRun } = (held ?? {}) as Judges
  if (!held || typeof failedRun !== 'function' || judged.has(held)) return
  judged.add(held)
  ;(held as Judges).failedRun = function (input) {
    quietly(() => {
      const execution = executing.getStore()
      const error = execution && input.error instanceof Error && cleaned(input.error, (one) => this.config.telemetry.sanitizeError(one))
      if (error) threw.set(execution!, error)
    })
    return failedRun.call(this, input)
  }
}
/** A worker that the app or a test makes by itself never goes through the container. */
async function hearAll(app: ApplicationService) {
  if (!app.config?.get('outbox')) return
  // In a file that was compiled nothing is found by its name, and the worker of the container is enough.
  const { OutboxWorker } = ((await Promise.resolve(app.import('adonis-outbox/core')).catch(() => undefined)) ?? {}) as { OutboxWorker?: { prototype: object } }
  if (OutboxWorker) hearThrown(OutboxWorker.prototype)
}

function begin(execution: Execution) {
  const { task, workerId } = execution
  const { subjectType: type, subjectId, kind: name } = task
  const { id, attempt, run: nth } = runOf(task)
  const run = host.run({ name, id, attempt, about: aboutOf(task, { type, id: subjectId }), readyAt: task.runAt, from: isTrace(task.traceId) ? task.traceId! : undefined })
  const log = logOf(run)
  if (!log) return undefined
  const payload = payloadOf(name, task.payload)
  // What only the outbox knows of it.
  log.set({ workerId, task: { run: nth, ...(type && subjectId && !subjectId.includes('@') ? { subject: { type, id: subjectId } } : {}), ...(task.causedBy ? { causedBy: task.causedBy } : {}), ...(payload ? { payload } : {}) } })
  running.set(execution, run)
  byTask.set(task, run)
  open.set(task.id, log)
  return log
}

const isOf = (span: Span | undefined, task: Task) => (span as { attributes?: Record<string, unknown> } | undefined)?.attributes?.['task.id'] === task.id

/** In a step of its own, unless `OutboxInstrumentation` of the package has opened one. */
function enter(channel: Parameters<typeof enterOn>[0], execution: Execution) {
  const run = running.get(execution)
  if (!run) return
  const waited = unsure.get(execution.task.id)
  if (waited) say(waited)
  enterOn(channel, run)
}

/** The app may open a span of its own for the run after us. When that is the one its work is in, ours is not sent. */
function settling({ task }: Settlement) {
  const run = byTask.get(task)
  const [ours, active] = [run && stepOf(run), trace.getActiveSpan()]
  if (run && ours && isOf(active, task) && active!.spanContext().traceId !== ours.spanContext().traceId) giveStep(run)
}

/** What the settlement says, and not what the handler did: a retry it asked for may have been its last. */
export function endOf(task: Pick<Task, 'standing'>, { type, code, reason, error }: Outcome, next: Next) {
  const again = next.state === 'QUEUED'
  const retryAt = again && next.runAt ? { retryAt: next.runAt.toISOString() } : {}
  if (type === 'WAIT') return { outcome: 'skipped', taskOutcome: { type: task.standing ? 'SKIP' : 'WAIT', code: reason }, task: task.standing ? {} : retryAt }
  if (type === 'SKIP') return { outcome: 'skipped', taskOutcome: { type: again && !task.standing ? 'AGAIN' : 'SKIP', code: reason }, task: task.standing ? {} : retryAt }
  if (type === 'DONE' || type === 'AGAIN') return again && !task.standing ? { outcome: 'succeeded', taskOutcome: { type: 'AGAIN' }, task: retryAt } : { outcome: 'succeeded', taskOutcome: { type: 'DONE' }, task: {} }
  return { outcome: 'failed', reason: code, taskOutcome: { type: again ? 'RETRY' : 'FAILED', code, ...(error ? { reason: error } : {}) }, task: retryAt }
}

function end(execution: Execution) {
  const run = running.get(execution)
  const log = run && logOf(run)
  if (!run || !log) return
  const { task, outcome } = execution
  running.delete(execution)
  if (open.get(task.id) === log) open.delete(task.id)
  const next = settled.get(task)
  const thrown = threw.get(execution) ?? toldOf.get(execution)
  gather(run, thrown)
  // What the package calls every one of them, when it opens the event of the app.
  if (log.getContext().operation === 'tasks.run') log.set({ operation: task.kind })
  if (!outcome || !next) {
    const { error } = execution
    return lose(run, error ? wordsOf(error) : 'its lease had run out, and another worker may have it', error ? 'error' : 'warn')
  }
  const said = endOf(task, outcome, next)
  const { type } = said.taskOutcome
  // One that the handler asked to try again is its plan. One that threw, that has no try left, or in which something broke, is a problem.
  const isProblem = said.outcome === 'failed' && (type === 'FAILED' || outcome.code === 'UNEXPECTED_ERROR' || toldOf.has(execution))
  const { task: about, ...own } = log.getContext()
  // `runJob()` in the handler gave it its own kind, and the kind of the run is the one of the outbox. A name that the app gave stays.
  const renamed = own.operation === (about as { kind?: string } | undefined)?.kind
  // The outbox has more words for how one ends than the contract has.
  lastly(run, { ...(renamed ? { operation: task.kind } : {}), ...said, task: { kind: task.kind, ...said.task }, ...(isProblem && !thrown ? { error: { name: outcome.code, message: outcome.error ?? outcome.code, ...(own.error as object | undefined) } } : {}) })
  if (isProblem) return run.failed(thrown ?? outcome.error ?? outcome.code, { last: type === 'FAILED' })
  if (said.outcome === 'skipped') return run.skipped(said.taskOutcome.code ?? type)
  if (said.outcome === 'succeeded') return run.done()
  log.setLevel('warn')
  run.later(outcome.code ?? type, { at: next.runAt })
}

/** What the worker keeps to itself. None of it is on a channel of the package, so it is heard where it happens. */
type Lease = { extendLease: (input: { taskId: string }) => Promise<boolean> }
type Fails = { start: (input: { error: unknown; step?: string }) => unknown; end: (step?: string) => unknown }
type Worker = { adapter?: Lease; pollOutage?: Fails; switchOutage?: Fails }
const heardWorkers = new WeakSet<object>()
const isNew = (one: object) => !heardWorkers.has(one) && Boolean(heardWorkers.add(one))
function hearWorker({ adapter, pollOutage, switchOutage }: Worker) {
  if (typeof adapter?.extendLease === 'function' && isNew(adapter)) {
    const { extendLease } = adapter
    adapter.extendLease = async (input) => {
      try {
        const isHeld = await extendLease.call(adapter, input)
        if (!isHeld) quietly(() => missedBeat(open.get(input.taskId), { isLost: true }))
        return isHeld
      } catch (error) {
        quietly(() => missedBeat(open.get(input.taskId), { why: whyOf(error) }))
        throw error
      }
    }
  }
  // The package logs how it began. Its end says how long it was.
  for (const [what, part] of [['The outbox', pollOutage], ['The switches of the outbox', switchOutage]] as const) {
    if (typeof part?.start !== 'function' || typeof part.end !== 'function' || !isNew(part)) continue
    const { start, end } = part
    const outage = outageOf(what)
    part.start = (input) => (quietly(() => outage.fails(whyOf(input.error), input.step)), start.call(part, input))
      part.end = (step) => {
      quietly(() => outage.works(step))
      isTold = true
      try {
        // It says so before it waits for anything.
        return end.call(part, step)
      } finally {
        isTold = false
      }
    }
  }
}

/** What the package tells the log of its telemetry, and nobody else. */
type Say = { level: 'debug' | 'info' | 'warn' | 'error'; message: string; error?: unknown; fields?: Record<string, unknown> }
type Telemetry = { log?: (said: Say) => void; sanitizeError?: Clean }
/** While it says what has a line of ours already. */
let isTold = false
function saidOf({ level, message, error, fields: { task, delivery, ...fields } = {} }: Say, clean: Clean = (one) => one as Error) {
  // With no Vigie and no test, it is as silent as the app made it. A run that failed or was lost has said so.
  if ((!isRead() && !isHeard()) || isTold || (task && 'attempt' in (task as object))) return
  const { id, kind } = (task ?? {}) as Partial<Task>
  const said = error instanceof Error ? cleaned(error, (one) => (one === error ? error : clean(one))) : undefined
  if (said && level === 'error' && isOfItsRun(said)) return
  const line = openOwn({ action: 'outbox.said', message, ...fields, ...(id ? { task: { id, name: kind } } : {}), ...(delivery ? { delivery } : {}), ...getActiveTraceContext() })
  if (said) line.error(said)
  if (level === 'warn' || level === 'error') line.setLevel(level)
  sendLine(line)
}
/** What a run told that log, having caught it: a delivery that failed, and that is tried again. */
const toldOf = new WeakMap<Execution, Error>()
/** One failure is one problem: the first error that a run tells is why it failed. Those after it have a line of their own. */
function isOfItsRun(error: Error) {
  const execution = executing.getStore()
  const run = execution && running.get(execution)
  const log = run && logOf(run)
  // What the app hangs on its end does not say how it went.
  if (!log || log.getContext().error || threw.has(execution) || execution.outcome || settled.has(execution.task)) return false
  toldOf.set(execution, error)
  log.error(error)
  return true
}
/** An app that gives a telemetry of its own without a `log` loses all of that: a hook that failed, a message that was not delivered. One that has a `log` has chosen what is said, and its logger is heard. */
function withLog<T extends Telemetry | undefined>(own: T): T {
  if (!own || typeof own.log === 'function') return own
  return new Proxy({} as Telemetry, {
    get(_, name) {
      if (name === 'log') return (said: Say) => void quietly(() => saidOf(said, own.sanitizeError?.bind(own)))
      const value = own[name as keyof Telemetry] as unknown
      return typeof value === 'function' ? value.bind(own) : value
    },
  }) as T
}
function hearTelemetry(app: ApplicationService) {
  const config = app.config?.get<{ telemetry?: Telemetry | ((app: ApplicationService) => unknown) } | undefined>('outbox')
  const given = config?.telemetry
  if (given) config.telemetry = typeof given === 'function' ? async (from: ApplicationService) => withLog((await given(from)) as Telemetry | undefined) : withLog(given)
}

/** A worker was lost and its tasks were taken back. Each is the end of the attempt it had begun. */
function noteReclaimed({ expired, failedTasks }: Reclaimed) {
  const over = new Set(failedTasks.map(({ id }) => id))
  for (const task of expired) {
    const log = openOwn(ranOut({ ...runOf(task), key: aboutOf(task, { type: task.subjectType, id: task.subjectId }), worker: task.workerId, over: over.has(task.id) }))
    log.setLevel(over.has(task.id) ? 'error' : 'warn')
    sendLine(log)
  }
}

// ── Sent and received ───────────────────────────────────────────────────────────────────────────────────────────────

type Delivery = { id: string; name: string; run?: { claimed: true; sent: number; failed: number; skipped: number; remaining: number; uncertain: number } | { claimed: false; uncertain: boolean; waitUntil: Date | null } }
type Message = { consumer: string; messageId: string; duplicate?: boolean }
/** An id that the app or a provider made. It can hold the address of a person. */
const plainId = (id: string) => (id.includes('@') ? undefined : id)

function noteDelivery({ id, name, run }: Delivery) {
  // Another worker is sending it, or its time has not come: nothing was done here.
  if (!run || (!run.claimed && run.waitUntil)) return
  const none = { sent: 0, failed: 0, skipped: 0 }
  const now: DeliveryNow = run.claimed
    ? { name, id: plainId(id), sent: run.sent, unknown: run.uncertain, failed: run.failed, skipped: run.skipped, remaining: run.remaining || undefined }
    : { name, id: plainId(id), ...none, unknown: Number(run.uncertain), already: run.uncertain ? undefined : 1 }
  const said = now.already ? 'nothing left to send' : `${now.sent} sent${now.unknown ? `, ${now.unknown} without an answer` : ''}${now.failed ? `, ${now.failed} refused` : ''}`
  note(`${name}: ${said}`, (before) => delivered(now, before.delivery as DeliveryNow | undefined), 'delivery.run')
}

function noteReceived({ consumer, messageId, duplicate }: Message) {
  // It failed, and what sent it will send it again.
  if (duplicate === undefined) return
  note(`${consumer}: ${duplicate ? 'a message that came before, so nothing was done' : 'a message processed'}`, (before) => (!duplicate && before.inbox ? {} : received({ consumer, messageId: plainId(messageId), duplicate })), 'inbox.processed')
}

// ── A person acts ────────────────────────────────────────────────────────────────────────────────────────────────────

const ACTS = { cancel: 'cancel', ignore: 'ignore', requeue: 'requeue', runNow: 'now' } as const
type Asks = { actorId?: string | null; reason?: string | null }
type Service = Record<keyof typeof ACTS, (input: Asks) => Promise<Task>>
const heard = new WeakSet<Service>()
/** The package says to nobody that a task was queued again, so what a person asks of it is heard where it is asked. */
function hear(service: Service) {
  if (heard.has(service)) return
  heard.add(service)
  for (const [method, act] of Object.entries(ACTS) as [keyof typeof ACTS, (typeof ACTS)[keyof typeof ACTS]][]) {
    const asks = service[method]
    if (typeof asks !== 'function') continue
    service[method] = async (input) => {
      const task = await asks.call(service, input)
      quietly(() => noteAct(act, task, input))
      return task
    }
  }
}
function noteAct(act: (typeof ACTS)[keyof typeof ACTS], task: Task, { actorId: by, reason: why }: Asks) {
  const { task: of, taskOutcome, outcome: _, ...said } = acted({ act, id: task.id, kind: task.kind, key: aboutOf(task, { type: task.subjectType, id: task.subjectId }), by, why })
  // The next tick of a clock is another run, which has no id yet.
  const line = task.standing ? {} : { task: of, taskOutcome, outcome: _ }
  sendLine(openOwn({ ...said, ...line, ...getActiveTraceContext() }))
}

// ── As it stands ─────────────────────────────────────────────────────────────────────────────────────────────────────

type SwitchStatus = { key: string; enabled: boolean | null; default: string; description: string | null; until: Date | null; reason: string | null; actorId: string | null; updatedAt: Date | null; kinds: readonly string[]; revision: string | null; source: string; writable: boolean }
type KindSummary = { kind: string; switch: string | null; running: number; queued: number; waiting: number; oldestDueAt: Date | null }
type KindCount = { kind: string; state: string; standing: boolean; total: number; oldestDueAt: Date | null }
type Rhythm = { every?: number; dailyAt?: string; monthlyOn?: number; at?: string; timeZone?: string }
type Report = { kinds: readonly KindSummary[]; switches: readonly SwitchStatus[]; clocks: readonly { kind: string; switch: string | null; rhythm: Rhythm; task: { runAt: Date } | null }[] }
type Overview = { overview: (options: object) => Promise<Report>; countByKind: () => Promise<readonly KindCount[]> }

const iso = (at: Date | null | undefined) => at?.toISOString()
/** Whether the app lets Vigie turn its switches. */
let allowed = false
/** Whether it lets Vigie act on its jobs. */
let presses = false
type Allows = Pick<VigieConfig, 'allow' | 'answers'>
export function turnsSwitches({ allow, answers = fromEnv().answers }: Allows) {
  return (allowed = Boolean(allow?.switches && answers))
}
export function actsOnTasks({ allow, answers = fromEnv().answers }: Allows) {
  return (presses = Boolean(allow?.jobs && answers))
}
/** In the memory of one process, a change would reach no worker. */
const isKept = ({ writable, source }: SwitchStatus) => writable && source !== 'memory'

const switchNow = (status: SwitchStatus) => ({ ...readable(status), revision: status.revision ?? undefined, ...(allowed && isKept(status) ? { turns: true as const } : {}) })
/** One that cannot be read holds its tasks, as one that is off does. */
const readable = ({ key, enabled, default: usual, description, until, reason, actorId, updatedAt, kinds }: SwitchStatus) => ({
  key,
  enabled: enabled ?? false,
  ...(enabled === null ? { unavailable: true as const } : {}),
  default: usual === 'enabled',
  description: description ?? undefined,
  kinds: [...kinds],
  until: iso(until),
  changedAt: iso(updatedAt),
  reason: reason ?? undefined,
  by: actorId ?? undefined,
})

const [FIRST_AFTER, EVERY] = [1_000, 60_000]
/** The last runs and failures are known from their events, so nothing of them is asked. */
const ONLY_NOW = { hoursWindowMs: 1, daysWindowMs: 1, failureLimit: 0 }
export async function standsNow(overview: Overview) {
  const { kinds, switches, clocks } = await overview.overview(ONLY_NOW)
  const off = new Set(switches.filter(({ enabled }) => !enabled).map(({ key }) => key))
  // A clock that is stopped holds no work: its next tick is not a task that waits.
  const waits = kinds.some((kind) => kind.switch && off.has(kind.switch)) ? (await overview.countByKind()).filter(({ state, standing }) => state === 'QUEUED' && !standing) : []
  return standsLike({
    presses: presses ? [{ can: CAN, kinds: kinds.map(({ kind }) => kind) }] : [],
    kinds: kinds.map(({ kind, switch: own, running: now, queued, waiting, oldestDueAt }) => {
      const held = own && off.has(own) ? waits.filter((one) => one.kind === kind) : []
      const due = held.flatMap(({ oldestDueAt: at }) => (at ? [at.getTime()] : []))
      return { kind, due: queued, scheduled: waiting, running: now, held: held.reduce((sum, { total }) => sum + total, 0), oldestAt: iso(oldestDueAt ?? (due.length ? new Date(Math.min(...due)) : null)), switch: own ?? undefined }
    }),
    switches: switches.map(switchNow),
    clocks: clocks.map(({ kind, switch: own, rhythm, task }) => ({ kind, every: rhythm.every, at: rhythm.dailyAt ?? rhythm.at, timezone: rhythm.timeZone, monthDay: rhythm.monthlyOn, next: iso(task?.runAt), switch: own ?? undefined })),
  })
}

/** Said by whoever has a worker, for the whole queue. One that is long to count is counted less often. */
function sayStands(app: ApplicationService, send: typeof sendUnprinted, after = FIRST_AFTER) {
  setTimeout(async () => {
    const began = Date.now()
    if (isRead()) await quietly(async () => send(await unseen(async () => standsNow((await app.container.make('outbox.overview' as never)) as Overview))), 'How the outbox stands could not be read')
    sayStands(app, send, Math.max(EVERY, (Date.now() - began) * 60))
  }, after).unref()
}

type Change = { action: string; actorId?: string | null; reason: string; status?: SwitchStatus }
function noteSwitch({ action, actorId, reason, status }: Change) {
  if (!status) return
  const now = switchNow(status)
  sendLine(openOwn({ ...switched({ ...now, enabled: status.enabled ?? action === 'enable', changedAt: now.changedAt ?? new Date().toISOString(), reason, by: actorId ?? now.by }), ...getActiveTraceContext() }))
}

type How = { reason: string; actorId: string; until?: Date | null; ifRevision: string | null }
type Switches = { get: (key: string) => Promise<SwitchStatus> } & Record<'enable' | 'disable' | 'reset', (key: string, how: How) => Promise<SwitchStatus>>
const DOES = { on: 'enable', off: 'disable', default: 'reset' } as const

/** Turns a switch for somebody in Vigie, by the package itself: its hook, its event and its workers hear of it as ever. */
export const turning = (app: ApplicationService) => async (input: object, { id }: { id: string }): Promise<Turned> => {
  const { key, to, reason, until, revision } = input as Turn
  if (!Object.hasOwn(DOES, to) || typeof key !== 'string' || typeof reason !== 'string') return { refused: 'This version of the app does not know how to do that.' }
  const switches = (await app.container.make('outbox.switches' as never)) as Switches
  try {
    const now = await switches.get(key)
    if (!isKept(now)) return { refused: `The app keeps its switches in "${now.source}", and a change made there would not reach its workers.` }
    return { switch: switchNow(await switches[DOES[to]](key, { reason, actorId: `vigie:${id}`, ifRevision: revision, ...(to === 'default' ? {} : { until: until ? new Date(until) : null }) })) }
  } catch (error) {
    const code = String((error as { code?: unknown } | null)?.code ?? '')
    if (code === 'E_SWITCH_CONFLICT') return { refused: 'Somebody turned it since.' }
    if (code.startsWith('E_SWITCH_')) return { refused: (error as Error).message }
    throw error
  }
}

/**
 * Every run of adonis-outbox becomes one wide event, like the jobs of `@adonisjs/queue`. An error thrown in a listener of a
 * channel ends the whole worker, with every other task it holds. So nothing here throws.
 */
export async function recordOutbox(app: ApplicationService, send = sendUnprinted) {
  quietly(() => hearTelemetry(app))
  const record = tracingChannel<Records, Records>('adonis_outbox.task.record')
  record.start.subscribe((message) => void quietly(() => asked.set(message as Records, { at: Date.now(), within: context.active() })))
  record.asyncEnd.subscribe((message) => quietly(() => noteRecorded(app, message as Records)))

  const execute = tracingChannel<Execution, Execution>('adonis_outbox.task.execute')
  execute.start.bindStore(executionStorage as never, (execution: Execution) => (quietly(() => begin(execution)) ?? executionStorage.getStore()) as never)
  execute.start.bindStore(executing as never, (execution: Execution) => execution as never)
  execute.start.subscribe((message) => quietly(() => enter(execute, message as Execution)))
  execute.asyncEnd.subscribe((message) => quietly(() => end(message as Execution)))

  const settle = tracingChannel<Settlement, Settlement>('adonis_outbox.task.settle')
  settle.start.subscribe((message) => quietly(() => settling(message as Settlement)))
  settle.asyncEnd.subscribe((message) => {
    const { task, next } = message as Settlement
    if (next !== undefined) settled.set(task, next)
  })

  const delivery = tracingChannel<Delivery, Delivery>('adonis_outbox.delivery.run')
  delivery.asyncEnd.subscribe((message) => void quietly(() => noteDelivery(message as Delivery)))
  const inbox = tracingChannel<Message, Message>('adonis_outbox.inbox.process')
  inbox.asyncEnd.subscribe((message) => void quietly(() => noteReceived(message as Message)))
  app.container.resolving('outbox' as never, (service: never) => void quietly(() => (hear(service), keepTrace(service))))

  const change = tracingChannel<Change, Change>('adonis_outbox.switch.change')
  change.asyncEnd.subscribe((message) => quietly(() => noteSwitch(message as Change)))
  // Whoever makes a worker runs the queue. A process that only answers requests never does.
  let says = false
  app.container.resolving('outbox.worker' as never, (worker: never) => {
    quietly(() => (hearWorker(worker ?? {}), hearThrown(worker ?? {})))
    if (!says) sayStands(app, send)
    says = true
  })

  await quietly(() => hearAll(app))
  const emitter = await app.container.make('emitter')
  emitter.on('outbox:reclaimed' as never, (event: never) => void quietly(() => noteReclaimed(event)))
}
