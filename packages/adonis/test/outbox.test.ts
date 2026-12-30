import { afterAll, beforeEach, expect, test } from 'bun:test'
import { createLogger } from 'evlog'
import { enableDiagnosticsChannel } from 'evlog/diagnostics'
import { createLoggerStorage } from 'evlog/toolkit/storage'
import { tracingChannel } from 'node:diagnostics_channel'
import { context, SpanKind, trace } from '@opentelemetry/api'
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks'
import { TracerProvider, InMemorySpanExporter, SimpleSpanProcessor } from '@opentelemetry/sdk-trace'
import { type AppLog, joinWith, openOwn, weFollow } from '@vigiejs/sdk/app'
import { createMemoryAdapter, createMemoryDeliveryStore, createMemoryInboxStore, createMemorySwitchStore, defineSwitches, defineTasks, DeliveryRunner, deliveryTaskOutcome, OutboxInbox, OutboxOverview, OutboxService, OutboxSwitches, OutboxWorker, taskAgain, taskDone, taskFail, taskRetry, taskSkip, taskWait } from 'adonis-outbox/core'
import { OutboxInstrumentation } from 'adonis-outbox/otel'
import { type Heard, listenTo } from '../../../test/fixtures/heard.ts'
import { text, vigie } from '@vigiejs/sdk'
import { connectEvents } from '../src/logger.js'
import { runWithEvent, useLogger } from '../src/execution.ts'
import { actsOnTasks, recordOutbox, standsNow, turning, turnsSwitches } from '../src/outbox.ts'
import { CAN, pressing } from '../src/press.ts'
import { joined } from '../src/runs.ts'
import { runJob } from '../src/tasks.ts'

const sent = new InMemorySpanExporter()
// The tests of the other packages run in this process, and the first provider given is kept.
for (const each of [context, trace]) each.disable()
context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable())
const spans = new SimpleSpanProcessor({ exporter: sent })
trace.setGlobalTracerProvider(new TracerProvider({ spanProcessors: [spans] }))
weFollow(true)
afterAll(() => [context, trace].forEach((each) => each.disable()))

const there = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => Response.json({}) })
afterAll(() => void there.stop(true))
type Handler = Parameters<typeof defineTasks>[0] | ((task: never, tools: never) => Promise<unknown>)
let handler: Handler
let events: Heard[] = []
let reclaimed: (event: unknown) => void = () => {}
/** The outbox of the app, as its provider makes it, in memory. */
const make = (telemetry: object = {}) => {
  const adapter = createMemoryAdapter()
  const run = ((one: never, tools: never) => (handler as (task: never, tools: never) => Promise<never>)(one, tools)) as never
  const registry = defineTasks()({ mail: { handler: run, retryLadderMs: [60_000] }, clock: { handler: run, clock: { every: 60_000 } } } as never)
  const config = { registry, adapter, telemetry: { log: () => {}, ...telemetry }, hooks: { onReclaimed: (event: unknown) => reclaimed(event) } }
  return { adapter, outbox: new OutboxService(config as never) as OutboxService<any>, worker: new OutboxWorker(config as never) as OutboxWorker<any>, rival: new OutboxWorker(config as never) as OutboxWorker<any> }
}
let here = make()
/** One with switches, as `switches.database()` gives them. */
const withSwitches = (source?: string) => {
  const adapter = createMemoryAdapter()
  const catalog = defineSwitches({ mailer: { description: 'Every e-mail' }, crm: { default: 'disabled' } })
  const handler = async () => taskDone()
  const registry = defineTasks(catalog)({ mail: { switch: 'mailer', handler }, contact: { switch: 'crm', handler }, sweep: { switch: 'crm', handler, clock: { every: 60_000 } }, close: { switch: false, handler, clock: { dailyAt: '23:30', timeZone: 'Europe/Paris' } } } as never)
  const switches = new OutboxSwitches({ ...catalog, store: source ? { ...createMemorySwitchStore(), source } : createMemorySwitchStore(), registry } as never) as OutboxSwitches<any>
  const config = { registry, adapter, switches, telemetry: { log: () => {} } }
  return { switches, outbox: new OutboxService(config as never) as OutboxService<any>, worker: new OutboxWorker(config as never) as OutboxWorker<any>, overview: new OutboxOverview(config as never) }
}
let switched = withSwitches()
const stands: Record<string, any>[] = []
const made = new Map<string, (service?: unknown) => void>()
const madeWorker = (worker?: unknown) => made.get('outbox.worker')!(worker)
const app = { config: { get: () => ({}) }, import: (name: string) => import(name), container: { make: async (name: string) => (name === 'emitter' ? { on: (_: string, listener: typeof reclaimed) => (reclaimed = listener) } : name === 'outbox.overview' ? switched.overview : name === 'outbox.switches' ? switched.switches : here.outbox), resolving: (name: string, then: () => void) => made.set(name, then) } }
joinWith(joined)
await recordOutbox(app as never, (event) => void stands.push(event))

beforeEach(async () => {
  await spans.forceFlush()
  sent.reset()
  events = []
  here = make()
  made.get('outbox')!(here.outbox)
  handler = async () => taskDone()
  listenTo((event) => void events.push(event))
})
const mail = { kind: 'mail', key: 'o_1', createdBy: 'test' }
const ended = () => events.filter(({ task: one }) => (one as { kind?: string } | undefined)?.kind)
const recorded = async () => (await spans.forceFlush(), sent.getFinishedSpans().flatMap((span) => span.events.filter(({ name }) => name === 'task.recorded').map(({ attributes }) => ({ on: span.name, trace: span.spanContext().traceId, ...attributes }))))
const attempt = () => here.worker.processDue({ limit: 1 })
/** Runs what waits, however far its next run is. */
const later = (hours = 1) => here.worker.processDue({ limit: 1, now: new Date(Date.now() + hours * 3_600_000) })
/** The app's own database, as a transaction of the memory. */
const inTransaction = (work: (tx: never) => Promise<unknown>) => (here.adapter as unknown as { transaction: (run: (tx: never) => Promise<unknown>) => Promise<unknown> }).transaction(work)

test('a request says what it recorded, and one merged into a task that waits is not a new one', async () => {
  let id = ''
  await trace.getTracer('app').startActiveSpan('POST /orders', async (span) => {
    ;({ id } = await here.outbox.record({ ...mail, subject: { type: 'order', id: '7' }, runAt: new Date(4e12) }))
    await here.outbox.record(mail)
    span.end()
  })
  expect(await recorded()).toMatchObject([{ on: 'POST /orders', 'task.id': id, 'task.kind': 'mail', 'task.key': 'order:7', 'task.runAt': new Date(4e12).toISOString() }])
})

test('one written in a transaction is said once that commits, in the trace of the request that is over', async () => {
  let id = ''
  let request = ''
  await trace.getTracer('app').startActiveSpan('POST /orders', async (span) => {
    request = span.spanContext().traceId
    await inTransaction(async (tx) => {
      ;({ id } = await here.outbox.record(mail, { tx }))
    })
    span.end()
  })
  expect(await recorded()).toEqual([])
  await Bun.sleep(1_100)
  expect(await recorded()).toMatchObject([{ on: 'outbox.record', trace: request, 'task.id': id, 'task.kind': 'mail' }])
})

test('one that is rolled back never existed', async () => {
  await inTransaction(async (tx) => {
    await here.outbox.record(mail, { tx })
    throw new Error('No stock')
  }).catch(() => {})
  await Bun.sleep(1_100)
  expect(await recorded()).toEqual([])
  expect(events).toEqual([])
})

test('a run that comes before anyone looked says that its task was written', async () => {
  await inTransaction((tx) => here.outbox.record(mail, { tx }))
  await attempt()
  await Bun.sleep(1_100)
  expect(await recorded()).toHaveLength(1)
})

test('a run is one event: what it was, how long it waited, and that a worker took it', async () => {
  const { id } = await here.outbox.record({ ...mail, runAt: new Date(Date.now() - 5_000) })
  await attempt()
  expect(events).toMatchObject([
    { action: 'task.started', workerId: here.worker.workerId, task: { id, attempt: 1, run: 1 } },
    { operation: 'mail', outcome: 'succeeded', workerId: here.worker.workerId, taskOutcome: { type: 'DONE' }, task: { id, kind: 'mail', key: 'o_1', attempt: 1, run: 1 } },
  ])
  expect((ended()[0]!.task as { waitMs: number }).waitMs).toBeWithin(5_000, 6_000)
  const span = sent.getFinishedSpans().find(({ name }) => name === 'task mail')!
  expect(span).toMatchObject({ kind: SpanKind.CONSUMER, attributes: { 'task.id': id, 'task.kind': 'mail' } })
  expect(ended()[0]).toMatchObject({ traceId: span.spanContext().traceId, spanId: span.spanContext().spanId })
})

test('what the handler does is in the trace of its run, and the worker is not left in it', async () => {
  handler = async () => {
    await Bun.sleep(1)
    trace.getTracer('app').startSpan('SELECT').end()
    return taskDone()
  }
  await here.outbox.record(mail)
  const working = attempt()
  expect(trace.getActiveSpan()).toBeUndefined()
  await working
  const [query, run] = ['SELECT', 'task mail'].map((name) => sent.getFinishedSpans().find((span) => span.name === name)!)
  expect(query!.parentSpanContext?.spanId).toBe(run!.spanContext().spanId)
})

test('the settlement says how a run ended, not the handler', async () => {
  const { id } = await here.outbox.record(mail)
  handler = async () => taskWait({ reason: 'BANK_CLOSED', until: new Date(Date.now() + 60_000) })
  await attempt()
  handler = async () => Promise.reject(new Error('The mail server is away'))
  await later()
  // The same answer, and it was the last try it had.
  await later(2)
  const [waited, retried, gaveUp] = ended()
  expect(waited).toMatchObject({ outcome: 'skipped', taskOutcome: { type: 'WAIT', code: 'BANK_CLOSED' }, task: { id, attempt: 1, run: 1, retryAt: expect.any(String) } })
  expect(retried).toMatchObject({ level: 'error', outcome: 'failed', taskOutcome: { type: 'RETRY', code: 'UNEXPECTED_ERROR', reason: 'The mail server is away' }, error: { message: 'The mail server is away' }, task: { attempt: 1, run: 2, retryAt: expect.any(String) } })
  expect(gaveUp).toMatchObject({ level: 'error', outcome: 'failed', taskOutcome: { type: 'FAILED' }, task: { attempt: 2, run: 3 } })
  expect((gaveUp!.task as { retryAt?: string }).retryAt).toBeUndefined()
})

test('what a handler threw is on its run: its class, its stack and its code, as the app leaves them', async () => {
  using telemetry = vigie.test()
  handler = async () => Promise.reject(Object.assign(new TypeError('No template for ada@example.com'), { code: 'E_TEMPLATE' }))
  await here.outbox.record(mail)
  await attempt()
  const error = { name: 'TypeError', message: expect.stringContaining('No template for'), code: 'E_TEMPLATE', stack: expect.stringContaining('outbox.test.ts') }
  expect(ended()).toMatchObject([{ level: 'error', reason: 'UNEXPECTED_ERROR', taskOutcome: { type: 'RETRY', code: 'UNEXPECTED_ERROR' }, error }])
  expect(telemetry.runs).toMatchObject([{ outcome: 'failed', reason: 'UNEXPECTED_ERROR', last: false, event: { error } }])

  expect(telemetry.runs[0]!.event.error).not.toHaveProperty('cause')
})

test('what the app takes out of an error is in none of it: not in its message, its stack, or what caused it', async () => {
  const [mask, secret] = [(text: string) => text.replaceAll(/\S+-7781/g, '***'), 'parcel-7781\n    at parcel-7781 (/srv/parcel-7781.ts:1:1)']
  const again: ((error: Error) => Error)[] = [
    (error) => Object.assign(error, { message: mask(error.message) }),
    (error) => Object.assign(new Error(mask(error.message), { cause: error.cause }), { name: error.name, stack: error.stack }),
    () => new Error('An error of ours'),
  ]
  for (const sanitizeError of again) {
    events = []
    // The app has an event of its own for the run too.
    here = make({ sanitizeError, runWithEvent: async (_: object, run: (event: object) => Promise<unknown>) => run({ set() {}, error() {} }) })
    handler = async () => Promise.reject(new TypeError(`No label for ${secret}`, { cause: new RangeError(`Lost ${secret}`) }))
    await here.outbox.record(mail)
    await attempt()
    const { error } = ended()[0] as { error: { stack: string } }
    expect(error.stack).toContain('outbox.test.ts')
    expect(JSON.stringify(events)).not.toContain('7781')
  }
})

test('a test hears the word that the handler gave for why it failed', async () => {
  using telemetry = vigie.test()
  handler = async () => taskFail({ code: 'score-missing' })
  await here.outbox.record(mail)
  await attempt()
  expect(telemetry.runs).toMatchObject([{ outcome: 'failed', reason: 'score-missing', last: true, event: { reason: 'score-missing', error: { name: 'score-missing' } } }])
})

test('a retry that the handler asked for is no problem yet, and a failure or a skip ends the run', async () => {
  handler = async () => taskRetry({ code: 'NOT_READY' })
  await here.outbox.record(mail)
  await attempt()
  expect(ended()[0]).toMatchObject({ level: 'warn', taskOutcome: { type: 'RETRY', code: 'NOT_READY' } })
  expect(ended()[0]!.error).toBeUndefined()
  handler = async () => taskFail({ code: 'NO_ADDRESS', error: 'This customer has no address' })
  await later()
  expect(ended()[1]).toMatchObject({ level: 'error', taskOutcome: { type: 'FAILED', code: 'NO_ADDRESS' }, error: { name: 'NO_ADDRESS', message: 'This customer has no address' } })
  handler = async () => taskSkip('UNSUBSCRIBED')
  await here.outbox.record({ ...mail, key: 'o_2' })
  await attempt()
  expect(ended()[2]).toMatchObject({ level: 'info', outcome: 'skipped', taskOutcome: { type: 'SKIP', code: 'UNSUBSCRIBED' } })
  handler = async () => taskAgain({ at: new Date(Date.now() + 1_000) })
  await here.outbox.record({ ...mail, key: 'o_3' })
  await attempt()
  expect(ended()[3]).toMatchObject({ outcome: 'succeeded', taskOutcome: { type: 'AGAIN' }, task: { retryAt: expect.any(String) } })
})

test('the step of a try that failed is in error, also when the task will be tried again', async () => {
  handler = async () => taskRetry({ code: 'EXPORT_FAILED', error: 'Database query failed' })
  await here.outbox.record(mail)
  await attempt()
  handler = async () => {
    throw new Error('No connection')
  }
  await here.outbox.record({ ...mail, key: 'o_2' })
  await attempt()
  handler = async () => taskDone()
  await later()
  await spans.forceFlush()
  expect(ended().map(({ outcome }) => outcome)).toEqual(['failed', 'failed', 'succeeded'])
  expect(sent.getFinishedSpans().filter(({ name }) => name === 'task mail').map(({ status }) => status)).toEqual([{ code: 2, message: 'Database query failed' }, { code: 2, message: 'No connection' }, { code: 0 }])
})

test('a run that says it was refused stays refused, and its task fails as the outbox says', async () => {
  const refuse = () => useLogger()!.set({ outcome: 'denied', reason: 'ACCOUNT_MISMATCH' })
  handler = async () => (refuse(), taskFail({ code: 'NOT_STORED', error: 'Another account' }))
  await here.outbox.record(mail)
  await attempt()
  expect(ended()[0]).toMatchObject({ level: 'warn', outcome: 'denied', reason: 'ACCOUNT_MISMATCH', taskOutcome: { type: 'FAILED', code: 'ACCOUNT_MISMATCH', reason: 'Another account' } })
  expect(ended()[0]!.error).toBeUndefined()
  handler = async () => {
    refuse()
    throw new Error('Another account')
  }
  await here.outbox.record({ ...mail, key: 'o_2' })
  await attempt()
  expect(ended()[1]).toMatchObject({ level: 'warn', outcome: 'denied', reason: 'ACCOUNT_MISMATCH', taskOutcome: { type: 'RETRY' } })
  expect(ended()[1]!.error).toBeUndefined()
})

test('each tick of a clock is a run of its own, and its retries are of the same one', async () => {
  await here.worker.ensureStanding()
  await later()
  handler = async () => taskRetry({ code: 'NOT_READY' })
  await here.worker.processDue({ limit: 1, now: new Date(Date.now() + 7_200_000) })
  handler = async () => taskDone()
  await here.worker.processDue({ limit: 1, now: new Date(Date.now() + 9_000_000) })
  const ids = ended().map(({ task: one }) => (one as { id: string }).id)
  expect(ids[0]).not.toBe(ids[1])
  expect(ids[1]).toBe(ids[2]!)
  expect(ended().map(({ taskOutcome }) => (taskOutcome as { type: string }).type)).toEqual(['DONE', 'RETRY', 'DONE'])
  // Its key is the name of the kind, which says nothing about it.
  expect((ended()[0]!.task as { key?: string }).key).toBeUndefined()
})

test('a worker that was lost ends its attempt once, and what it says after that is no attempt', async () => {
  using telemetry = vigie.test()
  const { id } = await here.outbox.record(mail)
  const taken = Promise.withResolvers<void>()
  const answered = Promise.withResolvers<void>()
  handler = async () => (taken.resolve(), await answered.promise, taskDone())
  const slow = attempt()
  await taken.promise
  // As a process that hangs: another worker takes its task back, and does it.
  await here.rival.reclaimExpired({ now: new Date(Date.now() + 600_000) })
  handler = async () => taskDone()
  await here.rival.processDue({ limit: 1, now: new Date(Date.now() + 601_000) })
  answered.resolve()
  await slow
  expect(ended()).toMatchObject([
    { level: 'warn', workerId: here.worker.workerId, taskOutcome: { type: 'LEASE_LOST', reclaimed: true }, task: { id, attempt: 1, run: 1 } },
    { workerId: here.rival.workerId, taskOutcome: { type: 'DONE' }, task: { id, attempt: 2, run: 2 } },
  ])
  expect(events.at(-1)).toMatchObject({ action: 'task.lost', lost: { task: id }, level: 'warn' })
  // A test hears the one run that has an end, and what became of the other.
  expect(telemetry.runs).toMatchObject([{ id, attempt: 2, outcome: 'done', event: { level: 'info' } }])
  expect(telemetry.lines).toMatchObject([
    { level: 'warn', event: { outcome: 'failed', reason: 'LEASE_LOST', workerId: here.worker.workerId, task: { id, attempt: 1 } } },
    { level: 'warn', message: expect.stringContaining('its result was not kept'), event: { action: 'task.lost', lost: { task: id, why: expect.any(String) } } },
  ])
})

test('an event of the app is a line of a test, with the level that was said in it, and one that joins a run is that run', async () => {
  using telemetry = vigie.test()
  await runWithEvent({ operation: 'auth.library-log', message: 'Base URL is not set' }, () => useLogger().warn('Base URL is not set'))
  expect(telemetry.lines).toMatchObject([{ level: 'warn', message: 'Base URL is not set', event: { operation: 'auth.library-log', requestLogs: [{ level: 'warn' }] } }])
  handler = async (task: { id: string }) => {
    await runWithEvent({ task: { id: task.id, kind: 'mail' }, plan: 'team' }, () => useLogger().warn('No answer yet'))
    return taskDone()
  }
  await here.outbox.record(mail)
  await attempt()
  expect(telemetry.lines).toHaveLength(1)
  expect(telemetry.runs).toMatchObject([{ outcome: 'done', event: { plan: 'team' } }])
})

/** As Drizzle says that a query failed: with the query, and what was in it. */
const queryFailed = () => Object.assign(new Error('Failed query: update "outbox" set "mail" = $1\nparams: ada@shop.example', { cause: Object.assign(new Error('gone'), { code: '57P01' }) }), { name: 'DrizzleQueryError' })
/** One that beats every 5 ms and looks every 5 ms, made by the container of the app. */
const quick = (telemetry: object = {}, missed = 0) => {
  const adapter = createMemoryAdapter() as Record<string, any>
  const { extendLease } = adapter
  let beats = 0
  // As a database that is away for a moment.
  adapter.extendLease = async (input: object) => (++beats <= missed ? Promise.reject(queryFailed()) : extendLease.call(adapter, input))
  const registry = defineTasks()({ mail: { handler: (one: never, tools: never) => (handler as (task: never, tools: never) => Promise<never>)(one, tools) } } as never)
  const config = { registry, adapter, telemetry: { log: () => {}, ...telemetry }, options: { heartbeatMs: 5, leaseMs: 200, fenceMarginMs: 50, pollIntervalMs: 5, workerPresenceMs: 5 } }
  const worker = new OutboxWorker(config as never) as OutboxWorker<any>
  madeWorker(worker)
  return { adapter, worker, outbox: new OutboxService(config as never) as OutboxService<any> }
}

test('a beat that failed is on the event of its run, also when the app has an event of its own for it', async () => {
  const runWithEvent = async (event: object, run: (log: AppLog) => Promise<unknown>) => {
    const log = openOwn(event as never) as unknown as AppLog
    const result = await run(log)
    log.emit()
    return result
  }
  for (const telemetry of [{}, { runWithEvent }]) {
    events = []
    const { worker, outbox } = quick(telemetry, 2)
    handler = async () => (await Bun.sleep(40), taskDone())
    await outbox.record(mail)
    await worker.processDue({ limit: 1 })
    expect(ended()).toMatchObject([{ level: 'warn', outcome: 'succeeded', heartbeat: { failures: 2, why: 'DrizzleQueryError, 57P01' } }])
    expect(JSON.stringify(events)).not.toMatch(/ada@|update/)
  }
})

test('why a run could not be written down is said, and never with the query', async () => {
  const { adapter, worker, outbox } = quick()
  const { id } = await outbox.record(mail)
  handler = async () => {
    adapter.transaction = async () => Promise.reject(queryFailed())
    return taskDone()
  }
  await worker.processDue({ limit: 1 })
  expect(events.at(-1)).toMatchObject({ action: 'task.lost', level: 'error', message: 'mail ended and its result was not kept: DrizzleQueryError, 57P01', lost: { task: id, why: 'DrizzleQueryError, 57P01' } })
  expect(JSON.stringify(events)).not.toMatch(/ada@|update/)
})

test('the end of an outage is said once, with how long it was, whatever polls and steps failed', async () => {
  const { adapter, worker } = quick()
  const { claimTask, saveWorker } = adapter
  const fails = async () => Promise.reject(queryFailed())
  Object.assign(adapter, { claimTask: fails, saveWorker: fails })
  worker.start()
  await Bun.sleep(60)
  expect(events).toEqual([])
  Object.assign(adapter, { claimTask, saveWorker })
  await Bun.sleep(60)
  await worker.stop()
  expect(events).toMatchObject([{ level: 'info', action: 'queue.back', message: expect.stringMatching(/^The outbox works again, after \d+ ms: DrizzleQueryError, 57P01$/), outage: { why: 'DrizzleQueryError, 57P01', ms: expect.any(Number) } }])
})

test('the event the app has for its runs already is not a second one, and what it said is kept', async () => {
  here = make({
    runWithEvent: async (event: object, run: (log: AppLog) => Promise<unknown>) => {
      const log = openOwn(event as never) as unknown as AppLog
      const result = await run(log)
      log.set({ customer: 'c_9' } as never)
      log.emit()
      return result
    },
  })
  await here.outbox.record(mail)
  await attempt()
  expect(ended()).toHaveLength(1)
  expect(ended()[0]).toMatchObject({ operation: 'mail', customer: 'c_9', taskOutcome: { type: 'DONE' } })
})

test('with the logger of the app around each run, the run keeps what it is, and has what the app said and the error that it noted', async () => {
  await enableDiagnosticsChannel()
  using telemetry = vigie.test()
  const { storage, useLogger: own } = createLoggerStorage('a job')
  here = make({
    // The package gives it a name and ids of its own, which are not those that a run is followed by.
    runWithEvent: async ({ task: one, ...event }: { task?: object }, run: (log: unknown) => Promise<unknown>) => {
      const log = createLogger({ ...event, task: { ...one, id: 'theirs', key: '1', previousState: 'QUEUED' } })
      try { return await storage.run(log, () => run(log)) } finally { log.emit() }
    },
  })
  const does = async (work: Handler) => {
    handler = work
    await here.outbox.record({ ...mail, subject: { type: 'order', id: '1' } } as never)
    await attempt()
    return telemetry.runs.at(-1)!.event as Record<string, any>
  }
  const plain = await does(async () => taskDone())
  expect(plain).toMatchObject({ operation: 'mail', outcome: 'succeeded', task: { kind: 'mail', attempt: 1, key: 'order:1', previousState: 'QUEUED' } })
  expect(plain.task.id).not.toBe('theirs')
  expect(await does(async () => (own().set({ operation: 'orders.tell' }), taskDone()))).toMatchObject({ operation: 'orders.tell', task: { kind: 'mail' } })
  expect(await does(async () => (own().error(new RangeError('No disk')), taskDone()))).toMatchObject({ level: 'error', outcome: 'succeeded', error: { name: 'RangeError', message: 'No disk', stack: expect.stringContaining('No disk') } })
  expect(await does(async () => (own().error(new RangeError('No disk')), taskRetry({ code: 'LATER' })))).toMatchObject({ outcome: 'failed', taskOutcome: { type: 'RETRY', code: 'LATER' }, error: { name: 'RangeError', message: 'No disk' } })
  expect(telemetry.lines).toEqual([])
  // The package puts what broke the run on that event itself, over what was noted before.
  await later(3)
  expect(await does(async () => (own().error(new RangeError('No disk')), Promise.reject(new TypeError('No ink'))))).toMatchObject({ outcome: 'failed', error: { name: 'TypeError', message: 'No ink' } })
  expect(telemetry.lines).toEqual([])
})

test('a run that was lost has the name of its job, also with the logger of the app around it', async () => {
  await enableDiagnosticsChannel()
  using telemetry = vigie.test()
  const { adapter, worker, outbox } = quick({ runWithEvent: async (event: object, run: (log: unknown) => Promise<unknown>) => { const log = createLogger(event as never); try { return await run(log) } finally { log.emit() } } })
  await outbox.record(mail)
  handler = async () => ((adapter.transaction = async () => Promise.reject(queryFailed())), taskDone())
  await worker.processDue({ limit: 1 })
  expect(telemetry.lines.map(({ event }) => [event.action, event.operation])).toEqual([['task.lost', 'mail']])
})

test('runJob() in a handler fills the event of its run, and the kind stays the one of the outbox', async () => {
  handler = async () => {
    await runJob({ kind: 'emails.send', integration: 'mailhost' }, async ({ log, skip }) => (log.set({ template: 'welcome' } as never), skip('SEEN')))
    return taskDone()
  }
  await here.outbox.record(mail)
  await attempt()
  expect(ended()).toHaveLength(1)
  expect(ended()[0]).toMatchObject({ operation: 'mail', template: 'welcome', outcome: 'succeeded', task: { kind: 'mail', integration: 'mailhost' }, taskOutcome: { type: 'DONE' } })
})

test('with the spans of the package itself there is one for each run, also when they listen after us', async () => {
  const theirs = new OutboxInstrumentation()
  theirs.enable()
  try {
    await here.outbox.record(mail)
    await attempt()
  } finally {
    theirs.disable()
  }
  expect(trace.getActiveSpan()).toBeUndefined()
  const runs = sent.getFinishedSpans().filter(({ name }) => name === 'task mail')
  expect(runs).toHaveLength(1)
  expect(ended()).toHaveLength(1)
  expect(ended()[0]!.traceId).toBe(runs[0]!.spanContext().traceId)
})

test('a payload, a result and an address do not leave the app', async () => {
  handler = async () => taskDone({ secret: 'result' } as never)
  await here.outbox.record({ ...mail, key: 'ada@example.com', payload: { secret: 'payload' } })
  await attempt()
  expect(JSON.stringify([events, await recorded()])).not.toMatch(/secret|ada@/)
})

test('nothing here ever stops a worker, whatever a later version of the package says', async () => {
  for (const name of ['task.record', 'task.execute', 'task.settle']) expect(await tracingChannel(`adonis_outbox.${name}`).tracePromise(async () => 1, {})).toBe(1)
  expect(() => reclaimed({})).not.toThrow()
})

// ── Sent, received, and what a person did ─────────────────────────────────────────────────────────────────────────────

/** A delivery of the package, with nothing in it that knows Vigie. */
async function deliverer(name: string, ids: string[]) {
  const store = createMemoryDeliveryStore()
  for (const id of ids) await store.add({ id })
  return new DeliveryRunner({ name, store, telemetry: { log: () => {} } } as never)
}
const send = async () => 'accepted'
const plan = (sending: () => Promise<unknown> = send) => async () => ({ messages: [{ recipient: 'ada@example.com', prepare: async () => ({ send: sending }) }] })

test('what a run delivered is on its event, with nothing of who received it, and a second time nothing is sent', async () => {
  const mails = await deliverer('order-mail', ['d_1'])
  handler = async () => deliveryTaskOutcome(await mails.run({ id: 'd_1', plan: plan() } as never))
  await here.outbox.record(mail)
  await attempt()
  await here.outbox.record({ ...mail, key: 'o_2' })
  await attempt()
  expect(ended()).toMatchObject([
    { delivery: { name: 'order-mail', id: 'd_1', sent: 1, unknown: 0, failed: 0 }, taskOutcome: { type: 'DONE' } },
    { delivery: { name: 'order-mail', id: 'd_1', sent: 0, already: 1 }, taskOutcome: { type: 'SKIP', code: 'NOT_PENDING' } },
  ])
  expect(JSON.stringify(events)).not.toContain('ada@')
})

test('one whose answer was lost is unknown, and stays so', async () => {
  const mails = await deliverer('order-mail', ['d_1'])
  handler = async () => deliveryTaskOutcome(await mails.run({ id: 'd_1', plan: plan(async () => Promise.reject(new Error('socket hang up'))) } as never))
  await here.outbox.record(mail)
  await attempt()
  expect(ended()).toMatchObject([{ delivery: { sent: 0, unknown: 1 }, taskOutcome: { type: 'FAILED', code: 'DELIVERY_UNCERTAIN' } }])
})

test('two deliveries in one run are counted together, and one outside a run has a line of its own', async () => {
  const [mails, hooks] = [await deliverer('order-mail', ['d_1', 'ada@example.com']), await deliverer('stock-webhook', ['d_2'])]
  handler = async () => {
    await mails.run({ id: 'd_1', plan: plan() } as never)
    await hooks.run({ id: 'd_2', plan: plan() } as never)
    return taskDone()
  }
  await here.outbox.record(mail)
  await attempt()
  expect(ended()[0]!.delivery).toMatchObject({ name: 'order-mail, stock-webhook', id: 'd_1, d_2', sent: 2 })
  events = []
  await mails.run({ id: 'ada@example.com', plan: plan() } as never)
  expect(events).toMatchObject([{ operation: 'delivery.run', message: 'order-mail: 1 sent', delivery: { name: 'order-mail', sent: 1 } }])
  expect(events[0]!.delivery).not.toHaveProperty('id')
})

test('a message that comes twice is said to have come twice, and one that failed says nothing yet', async () => {
  const inbox = new OutboxInbox({ store: createMemoryInboxStore() } as never)
  const came = (messageId: string, run: () => Promise<unknown> = async () => {}) => inbox.process({ consumer: 'stripe', messageId, run } as never)
  await came('evt_1', () => Promise.reject(new Error('No such order'))).catch(() => {})
  expect(events).toEqual([])
  await came('evt_1')
  await came('evt_1')
  expect(events).toMatchObject([
    { operation: 'inbox.processed', message: 'stripe: a message processed', inbox: { consumer: 'stripe', messageId: 'evt_1', duplicate: false } },
    { message: 'stripe: a message that came before, so nothing was done', inbox: { duplicate: true } },
  ])
  events = []
  handler = async () => (await came('evt_1'), await came('<7@mail.example.com>'), taskDone())
  await here.outbox.record(mail)
  await attempt()
  // Of several, the one that came before is worth a word.
  expect(ended()).toMatchObject([{ inbox: { consumer: 'stripe', messageId: 'evt_1', duplicate: true } }])
  expect(JSON.stringify(events)).not.toContain('@mail')
})

test('a person who cancels, ignores, queues again or hurries is named with the reason, and it is no try', async () => {
  const by = { actorId: 'usr_1', reason: 'Asked by the customer' }
  const { id } = await here.outbox.record(mail)
  await here.outbox.runNow({ taskId: id, ...by })
  await here.outbox.cancel({ taskId: id, ...by })
  handler = async () => taskFail({ code: 'NO_ADDRESS' })
  const { id: other } = await here.outbox.record({ ...mail, key: 'o_2' })
  await attempt()
  events = []
  await here.outbox.requeue({ taskId: other, ...by })
  await attempt()
  await here.outbox.ignore({ taskId: other, ...by })
  const acts = events.filter(({ user }) => user)
  expect(acts).toMatchObject([
    { action: 'task.requeued', message: 'mail queued again: Asked by the customer', user: { id: 'usr_1' }, task: { id: other, kind: 'mail', key: 'o_2' }, taskOutcome: { type: 'REQUEUED', reason: 'Asked by the customer' } },
    { action: 'task.ignored', taskOutcome: { type: 'IGNORED' } },
  ])
  expect(acts[0]!.task).not.toHaveProperty('attempt')
  await expect(here.outbox.cancel({ taskId: other, ...by })).rejects.toThrow()
  expect(events.filter(({ user }) => user)).toHaveLength(2)
})

test('a clock that is asked to run now has a line, and no run that never comes', async () => {
  await here.worker.ensureStanding()
  const [clock] = here.adapter.tasks() as [{ id: string }]
  await here.outbox.runNow({ taskId: clock.id, actorId: 'usr_1', reason: 'Now please' })
  expect(events).toMatchObject([{ action: 'task.run_now', message: 'clock asked to run now: Now please', user: { id: 'usr_1' } }])
  expect(events[0]).not.toHaveProperty('task')
})

// ── Switches ─────────────────────────────────────────────────────────────────────────────────────────────────────────

test('a switch that is turned off says who, why and until when, in the trace of whoever pressed', async () => {
  const until = new Date(Date.now() + 3_600_000)
  let request = ''
  await trace.getTracer('app').startActiveSpan('POST /switches', async (span) => {
    request = span.spanContext().traceId
    await switched.switches.disable('mailer', { reason: 'The provider is down', actorId: 'usr_1', until })
    span.end()
  })
  expect(events).toMatchObject([{ action: 'switch.changed', message: 'mailer turned off', traceId: request, user: { id: 'usr_1' }, switch: { key: 'mailer', enabled: false, default: true, description: 'Every e-mail', kinds: ['mail'], reason: 'The provider is down', until: until.toISOString(), changedAt: expect.any(String) } }])
  // Who it was is said once, where it can be hidden.
  expect(JSON.stringify(events[0]!.switch)).not.toContain('usr_1')
  await switched.switches.reset('mailer', { reason: 'It is back' })
  expect(events[1]).toMatchObject({ message: 'mailer turned on', switch: { enabled: true, reason: 'It is back' } })
  expect(events[1]).not.toHaveProperty('user')
})

test('one that is refused or that the store cannot keep has not changed', async () => {
  await expect(switched.switches.disable('nothing' as never, { reason: 'x' })).rejects.toThrow()
  expect(events).toEqual([])
})

test('whoever has a worker says how the queue stands: what a switch holds, since when, and the next tick of a clock', async () => {
  switched = withSwitches()
  await switched.worker.ensureStanding()
  const asked = Date.now()
  await switched.outbox.record({ kind: 'contact', key: 'c_1', createdBy: 'test' })
  await switched.outbox.record({ kind: 'contact', key: 'c_2', createdBy: 'test', runAt: new Date(asked + 3_600_000) })
  await switched.outbox.record({ kind: 'mail', key: 'm_1', createdBy: 'test' })
  events = []
  stands.length = 0
  madeWorker()
  madeWorker()
  await Bun.sleep(1_100)
  expect(stands).toHaveLength(1)
  const [{ stands: now }] = stands as [{ stands: Record<string, any[]> }]
  const of = (kind: string) => now.kinds!.find((one) => one.kind === kind)
  expect(of('contact')).toMatchObject({ due: 0, scheduled: 0, held: 2, switch: 'crm' })
  expect(Math.abs(Date.parse(of('contact').oldestAt) - asked)).toBeLessThan(1_000)
  expect(of('mail')).toMatchObject({ due: 1, held: 0, switch: 'mailer' })
  // A clock that is stopped holds nothing.
  expect(of('sweep')).toMatchObject({ held: 0 })
  expect(now.switches).toEqual([{ key: 'mailer', enabled: true, default: true, description: 'Every e-mail', kinds: ['mail'] }, { key: 'crm', enabled: false, default: false, kinds: ['contact', 'sweep'] }])
  expect(now.clocks!.find(({ kind }) => kind === 'close')).toMatchObject({ at: '23:30', timezone: 'Europe/Paris', next: expect.any(String) })
  expect(now.clocks!.find(({ kind }) => kind === 'sweep')).toMatchObject({ every: 60_000, switch: 'crm' })
  expect(events).toEqual([])
})

const ada = { id: 'u_1', name: 'Ada', through: 'app' }
const inVigie = (more: object) => turning(app as never)({ key: 'crm', to: 'on', reason: 'It is back', revision: null, ...more }, ada)

test('nobody may turn a switch from Vigie unless the app says so, and has the key of its Vigie', async () => {
  switched = withSwitches('database')
  const turns = async () => (await standsNow(switched.overview as never)).stands.switches.map((one) => (one as { turns?: true }).turns)
  expect([turnsSwitches({}), turnsSwitches({ allow: { switches: true }, answers: '' }), turnsSwitches({ answers: 'vp_x' })]).toEqual([false, false, false])
  expect(await turns()).toEqual([undefined, undefined])
  expect(turnsSwitches({ allow: { switches: true }, answers: 'vp_x' })).toBe(true)
  expect(await turns()).toEqual([true, true])
  // In the memory of one process, the workers would never know.
  switched = withSwitches()
  expect(await turns()).toEqual([undefined, undefined])
  expect(await inVigie({})).toMatchObject({ refused: expect.stringContaining('memory') })
  expect(events).toEqual([])
})

test('a switch turned from Vigie is turned by the package, with who, why and until when, and is told as ever', async () => {
  switched = withSwitches('database')
  const until = new Date(Date.now() + 3_600_000).toISOString()
  const said = await inVigie({ until })
  expect(said).toMatchObject({ switch: { key: 'crm', enabled: true, default: false, until, reason: 'It is back', by: 'vigie:u_1', turns: true, revision: expect.any(String), changedAt: expect.any(String) } })
  expect(events).toMatchObject([{ action: 'switch.changed', user: { id: 'vigie:u_1' }, switch: { key: 'crm', enabled: true, reason: 'It is back' } }])
  const { revision } = (said as { switch: { revision: string } }).switch
  expect(await inVigie({ to: 'default', reason: 'Enough', revision })).toMatchObject({ switch: { enabled: false, reason: 'Enough' } })
})

test('one that somebody turned since, or that cannot be turned so, stays as it is', async () => {
  switched = withSwitches('database')
  await switched.switches.enable('crm', { reason: 'By hand' })
  events = []
  expect(await inVigie({ to: 'off' })).toEqual({ refused: 'Somebody turned it since.' })
  expect(await inVigie({ key: 'nothing' })).toMatchObject({ refused: expect.stringContaining('nothing') })
  const { revision } = await switched.switches.get('crm')
  for (const wrong of [{ reason: ' ' }, { until: '2020-01-01T00:00:00Z' }, { to: 'constructor' }, { reason: undefined }]) expect(await inVigie({ revision, ...wrong })).toMatchObject({ refused: expect.any(String) })
  expect(await switched.switches.isEnabled('crm')).toBe(true)
  expect(events).toEqual([])
  turnsSwitches({})
})

test('a run knows the request that recorded it, and what the app said of its customer in the run', async () => {
  connectEvents({ url: there.url.href, service: 'shop', environment: 'test' } as never)
  const customer = vigie.context({ customerId: text() })
  let request = ''
  handler = async () => {
    customer.set({ customerId: 'c1' })
    return taskDone()
  }
  await trace.getTracer('app').startActiveSpan('POST /orders', async (span) => {
    request = span.spanContext().traceId
    await here.outbox.record(mail)
    span.end()
  })
  await attempt()
  expect(ended().at(-1)).toMatchObject({ outcome: 'succeeded', cause: { trace_id: request, root_id: request }, customerId: 'c1' })
})

const pressed = (act: string, id: string, more: object = {}) => pressing(app as never)({ act, id, reason: 'The customer called', seen: 9, ...more }, ada)
const stateOf = async (id: string) => (await here.outbox.getTask(id)).state

test('what Vigie may do to a job is said only when the app allows it, and has the key of its Vigie', async () => {
  const said = async () => (await standsNow(switched.overview as never)).stands.presses
  expect([actsOnTasks({}), actsOnTasks({ allow: { switches: true }, answers: 'vp_x' }), actsOnTasks({ allow: { jobs: true }, answers: '' })]).toEqual([false, false, false])
  expect(await said()).toEqual([])
  expect(actsOnTasks({ allow: { jobs: true }, answers: 'vp_x' })).toBe(true)
  expect(await said()).toEqual([{ can: CAN, kinds: expect.arrayContaining(['mail', 'contact', 'sweep', 'close']) }])
  actsOnTasks({})
})

test('a job pressed from Vigie is acted on by the package, and says who and why once', async () => {
  const { id } = await here.outbox.record({ ...mail, runAt: new Date(4e12) })
  expect(await pressed('run-now', id)).toEqual({ done: true })
  handler = async () => taskFail('NO_ADDRESS')
  await attempt()
  expect(await stateOf(id)).toBe('FAILED')
  events = []
  expect(await pressed('requeue', id)).toEqual({ done: true })
  expect(events).toMatchObject([{ action: 'task.requeued', user: { id: 'vigie:u_1' }, task: { id }, taskOutcome: { type: 'REQUEUED', reason: 'The customer called' } }])
  expect(events).toHaveLength(1)
  expect(await pressed('cancel', id)).toEqual({ done: true })
  expect(await stateOf(id)).toBe('CANCELLED')
  expect(await pressed('requeue', id)).toEqual({ done: true })
  await attempt()
  expect(await pressed('ignore', id)).toEqual({ done: true })
  expect(await stateOf(id)).toBe('CANCELLED')
})

test('one that ran again since is asked about first, and one that cannot be done is refused in words', async () => {
  const { id } = await here.outbox.record(mail)
  handler = async () => taskFail('NO_ADDRESS')
  await attempt()
  events = []
  expect(await pressed('requeue', id, { seen: 0 })).toEqual({ ask: 'It ran again since. It failed for good.' })
  expect(await pressed('cancel', id)).toEqual({ refused: 'It failed for good.' })
  expect(await pressed('purge', id)).toMatchObject({ refused: expect.stringContaining('does not know') })
  expect(await pressed('constructor', id)).toMatchObject({ refused: expect.any(String) })
  expect(await pressed('requeue', 'nothing')).toEqual({ refused: 'The outbox has no such job any more.', gone: true })
  expect(await stateOf(id)).toBe('FAILED')
  expect(events).toEqual([])
  expect(await pressed('requeue', id, { seen: 0, sure: true })).toEqual({ done: true })
  handler = async () => taskDone()
  await attempt()
  expect(await pressed('requeue', id)).toEqual({ refused: 'It is done.' })
})

test('a tick of a schedule is found by the id Vigie has of it, and is not cancelled', async () => {
  await here.worker.ensureStanding()
  handler = async () => taskFail('NO_ANSWER')
  await later()
  const { id } = ended().at(-1)!.task as { id: string }
  expect(id).toMatch(/:\d+$/)
  expect(await pressed('cancel', id)).toEqual({ refused: 'It runs on a schedule, which only its switch stops.' })
  expect(await pressed('run-now', id)).toEqual({ done: true })
})
