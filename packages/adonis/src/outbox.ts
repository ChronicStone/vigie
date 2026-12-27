import { tracingChannel } from 'node:diagnostics_channel'
import { context, createContextKey, SpanStatusCode, trace, type Context, type Span } from '@opentelemetry/api'
import type { ApplicationService } from '@adonisjs/core/types'
import { createLogger, type AuditableLogger } from 'evlog'
import { acted, closed, delivered, opened, quietly, ranOut, received, standsLike, switched, type DeliveryNow, type Turn, type Turned, withoutValues } from '@vigiejs/sdk/app'
import type { VigieConfig } from './define_config.js'
import { keyOf, payloadOf } from './definitions.js'
import { executionStorage, getActiveTraceContext } from './execution.js'
import { sendUnprinted } from './logger.js'
import { CAN } from './press.js'
import { automatic, begins, enterSpan, open, sayRecorded, type Recorded } from './runs.js'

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
type Unsure = { tasks: Recorded[]; within: Context }
const unsure = new Map<string, Unsure>()
const LOOK_AFTER = [1_000, 5_000, 30_000, 120_000, 600_000]
/** What waits for its commit here. Past that, a task is known when its run begins. */
const MOST = 1_000

function say(one: Unsure) {
  for (const { id } of one.tasks) unsure.delete(id)
  sayRecorded(one.tasks, 'outbox.record', one.within)
}

async function look(app: ApplicationService, one: Unsure) {
  const { id } = one.tasks[0]!
  try {
    const outbox = (await app.container.make('outbox' as never)) as Outbox
    await unseen(() => outbox.getTask(id))
  } catch {
    return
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
  if (!before || !message.recorded) return
  // One that was merged into a task that waits already is not a new one.
  const tasks = message.recorded.filter(({ created }) => created).map(({ id, kind, key }): Recorded => {
    const record = message.records.find((one) => one.kind === kind && one.key === key)
    const runAt = record?.runAt && record.runAt.getTime() > before.at ? record.runAt : undefined
    // Written on its own it may be done already, so it counts from when it was asked. In a transaction nobody has it yet.
    return { id, kind, key: aboutOf({ kind, key, payload: record?.payload }, record?.subject), runAt, at: message.transactional ? Date.now() : before.at }
  })
  if (!tasks.length) return
  if (!message.transactional) return sayRecorded(tasks, 'outbox.record', before.within)
  if (unsure.size + tasks.length > MOST) return
  const one = { tasks, within: before.within }
  for (const { id } of tasks) unsure.set(id, one)
  lookLater(app, one)
}

// ── Run ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

const isTrace = (text: string | null | undefined) => /^[0-9a-f]{32}$/.test(text ?? '')
/** A task keeps the trace of the request that recorded it, unless the app already keeps something else there. */
function keepTrace(service: { config?: { telemetry?: { getCorrelationId?: () => string | null } } }) {
  const telemetry = service.config?.telemetry
  const own = telemetry?.getCorrelationId
  if (own) telemetry.getCorrelationId = () => own.call(telemetry) ?? getActiveTraceContext().traceId ?? null
}

type Run = { log: AuditableLogger; span?: Span; leave?: () => void }
const running = new WeakMap<Execution, Run>()
const byTask = new WeakMap<Task, Run>()
const settled = new WeakMap<Task, Next | null>()

function begin(execution: Execution) {
  const { task, workerId } = execution
  const about = aboutOf(task, { type: task.subjectType, id: task.subjectId })
  const payload = payloadOf(task.kind, task.payload)
  const { subjectType: type, subjectId: id } = task
  const log = createLogger({
    operation: task.kind,
    workerId,
    task: { ...runOf(task), waitMs: Math.max(0, Date.now() - task.runAt.getTime()), ...(about ? { key: about } : {}), ...(type && id && !id.includes('@') ? { subject: { type, id } } : {}), ...(task.causedBy ? { causedBy: task.causedBy } : {}), ...(payload ? { payload } : {}) },
  })
  const run = { log }
  opened(log, undefined, isTrace(task.traceId) ? task.traceId : undefined)
  running.set(execution, run)
  byTask.set(task, run)
  automatic.add(log)
  open.set(task.id, log)
  return log
}

const isOf = (span: Span | undefined, task: Task) => (span as { attributes?: Record<string, unknown> } | undefined)?.attributes?.['task.id'] === task.id

/** The span of the run, unless `OutboxInstrumentation` of the package has opened one. A worker has none of its own. */
function enter(channel: Parameters<typeof enterSpan>[0], execution: Execution) {
  const { task, workerId } = execution
  const run = running.get(execution)
  if (!run) return
  const waited = unsure.get(task.id)
  if (waited) say(waited)
  const { id, kind, run: nth, attempt } = runOf(task)
  let within = context.active()
  if (!isOf(trace.getActiveSpan(), task)) {
    ;({ span: run.span, within } = enterSpan(channel, `task ${kind}`, { 'task.id': id, 'task.kind': kind, 'task.attempt': attempt, 'task.run': nth }))
  }
  context.with(within, () => {
    run.log.set(getActiveTraceContext())
    begins({ id, kind, run: nth, attempt, key: aboutOf(task, { type: task.subjectType, id: task.subjectId }), worker: workerId })
  })
}

/** The app may open a span of its own for the run after us. When that is the one its work is in, ours is not sent. */
function settling({ task }: Settlement) {
  const run = byTask.get(task)
  const active = trace.getActiveSpan()
  if (!run?.span || !isOf(active, task) || active!.spanContext().traceId === run.span.spanContext().traceId) return
  run.span = undefined
  run.log.set(getActiveTraceContext())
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
  if (!run) return
  const { task, outcome } = execution
  const { log, span } = run
  running.delete(execution)
  if (open.get(task.id) === log) open.delete(task.id)
  const next = settled.get(task)
  if (!outcome || !next) {
    lost(execution, run)
    return span?.end()
  }
  const said = endOf(task, outcome, next)
  // One that the handler asked to try again is its plan. One that threw, or that has no try left, is a problem.
  const isProblem = said.outcome === 'failed' && (said.taskOutcome.type === 'FAILED' || outcome.code === 'UNEXPECTED_ERROR')
  const { task: about, ...own } = log.getContext()
  // `runJob()` in the handler gave it its own kind, and the kind of the run is the one of the outbox. A name that the app gave stays.
  const renamed = own.operation === (about as { kind?: string } | undefined)?.kind
  if (isProblem) log.set({ error: { name: outcome.code, message: outcome.error ?? outcome.code, ...(own.error as object | undefined) } })
  if (said.outcome === 'failed') log.setLevel(isProblem ? 'error' : 'warn')
  log.set({ ...(renamed ? { operation: task.kind } : {}), ...said, task: { kind: task.kind, ...said.task } })
  closed(log)
  if (said.outcome === 'failed') span?.setStatus({ code: SpanStatusCode.ERROR, message: withoutValues(outcome.error ?? outcome.code ?? '') })
  log.emit()
  span?.end()
}

/**
 * Its result was not kept: another worker has the task, or the database did not answer. That attempt is counted when it is
 * taken back, so this is a line in the trace and not one more attempt.
 */
function lost({ task, error }: Execution, { log }: Run) {
  const { task: _, taskOutcome: _type, outcome: _outcome, ...rest } = log.getContext()
  const why = error instanceof Error ? error.message : 'its lease had run out, and another worker may have it'
  const line = createLogger({ ...rest, action: 'task.lost', message: `${task.kind} ended and its result was not kept: ${why}`, lost: { task: runOf(task).id } })
  line.setLevel(error ? 'error' : 'warn')
  line.emit()
}

/** A worker was lost and its tasks were taken back. Each is the end of the attempt it had begun. */
function noteReclaimed({ expired, failedTasks }: Reclaimed) {
  const over = new Set(failedTasks.map(({ id }) => id))
  for (const task of expired) {
    const log = createLogger(ranOut({ ...runOf(task), key: aboutOf(task, { type: task.subjectType, id: task.subjectId }), worker: task.workerId, over: over.has(task.id) }))
    log.setLevel(over.has(task.id) ? 'error' : 'warn')
    log.emit()
  }
}

// ── Sent and received ───────────────────────────────────────────────────────────────────────────────────────────────

type Delivery = { id: string; name: string; run?: { claimed: true; sent: number; failed: number; skipped: number; remaining: number; uncertain: number } | { claimed: false; uncertain: boolean; waitUntil: Date | null } }
type Message = { consumer: string; messageId: string; duplicate?: boolean }
/** An id that the app or a provider made. It can hold the address of a person. */
const plainId = (id: string) => (id.includes('@') ? undefined : id)

/** On the event of the work that does it, or on one of its own when nothing is going on. */
function note(message: string, fields: (before: Record<string, unknown>) => Record<string, unknown>, operation: string) {
  const current = executionStorage.getStore() as AuditableLogger | undefined
  if (current) return current.set(fields(current.getContext()))
  createLogger({ operation, action: operation, message, ...fields({}), ...getActiveTraceContext() }).emit()
}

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
  createLogger({ ...said, ...line, ...getActiveTraceContext() }).emit()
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
export function turnsSwitches({ allow, answers = process.env.VIGIE_ANSWERS }: Allows) {
  return (allowed = Boolean(allow?.switches && answers))
}
export function actsOnTasks({ allow, answers = process.env.VIGIE_ANSWERS }: Allows) {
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
    await quietly(async () => send(await unseen(async () => standsNow((await app.container.make('outbox.overview' as never)) as Overview))))
    sayStands(app, send, Math.max(EVERY, (Date.now() - began) * 60))
  }, after).unref()
}

type Change = { action: string; actorId?: string | null; reason: string; status?: SwitchStatus }
function noteSwitch({ action, actorId, reason, status }: Change) {
  if (!status) return
  const now = switchNow(status)
  createLogger({ ...switched({ ...now, enabled: status.enabled ?? action === 'enable', changedAt: now.changedAt ?? new Date().toISOString(), reason, by: actorId ?? now.by }), ...getActiveTraceContext() }).emit()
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
  const record = tracingChannel<Records, Records>('adonis_outbox.task.record')
  record.start.subscribe((message) => void quietly(() => asked.set(message as Records, { at: Date.now(), within: context.active() })))
  record.asyncEnd.subscribe((message) => quietly(() => noteRecorded(app, message as Records)))

  const execute = tracingChannel<Execution, Execution>('adonis_outbox.task.execute')
  execute.start.bindStore(executionStorage as never, (execution: Execution) => (quietly(() => begin(execution)) ?? executionStorage.getStore()) as never)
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
  app.container.resolving('outbox.worker' as never, () => {
    if (!says) sayStands(app, send)
    says = true
  })

  const emitter = await app.container.make('emitter')
  emitter.on('outbox:reclaimed' as never, (event: never) => void quietly(() => noteReclaimed(event)))
}
