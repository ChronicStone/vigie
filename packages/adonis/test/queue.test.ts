import { afterAll, afterEach, expect, test } from 'bun:test'
import { tracingChannel } from 'node:diagnostics_channel'
import { context, trace } from '@opentelemetry/api'
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks'
import { TracerProvider, InMemorySpanExporter, SimpleSpanProcessor } from '@opentelemetry/sdk-trace'
import { weFollow } from '@vigiejs/sdk/app'
import { choice, event, text, defineEntity, vigie } from '@vigiejs/sdk'
import { type Heard, listenTo } from '../../../test/fixtures/heard.ts'
import { readDefinitions } from '../src/definitions.ts'
import { connectEvents } from '../src/logger.js'
import { runWithEvent, useLogger } from '../src/execution.ts'
import { recordQueue } from '../src/queue.ts'

const sent = new InMemorySpanExporter()
// The tests of the other packages run in this process, and the first provider given is kept.
for (const each of [context, trace]) each.disable()
context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable())
const spans = new SimpleSpanProcessor({ exporter: sent })
trace.setGlobalTracerProvider(new TracerProvider({ spanProcessors: [spans] }))
weFollow(true)
afterEach(() => sent.reset())
recordQueue()
/** Without a Vigie, nothing of ours is written with a job. */
const there = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => Response.json({}) })
afterAll(() => void there.stop(true))

/** As @boringnode/queue does it. */
const dispatch = (message: object, work = async () => {}) => tracingChannel('boringqueue.job.dispatch').tracePromise(work, message)
const jobs = [{ id: 'a1', name: 'SendInvoice', createdAt: 1_798_000_000_000 }]
const said = async () => (await spans.forceFlush(), sent.getFinishedSpans().flatMap((span) => span.events.map(({ name, attributes }) => ({ on: span.name, name, ...attributes }))))

test('a request says which jobs it put in a queue', async () => {
  await trace.getTracer('app').startActiveSpan('POST /pay', async (span) => {
    await dispatch({ jobs, queue: 'mail' })
    span.end()
  })
  expect(await said()).toEqual([{ on: 'POST /pay', name: 'task.recorded', 'task.id': 'a1', 'task.kind': 'SendInvoice', 'task.queue': 'mail' }])
})

test('one put off says until when, and outside a request it has a span of its own', async () => {
  await dispatch({ jobs, queue: 'mail', delay: 60_000 })
  expect(await said()).toMatchObject([{ on: 'mail dispatch', 'task.runAt': new Date(1_798_000_060_000).toISOString() }])
})

test('one that waited already, or that the queue refused, is not a new one', async () => {
  await dispatch({ jobs, queue: 'mail', dedupOutcome: 'skipped' })
  await dispatch({ jobs, queue: 'mail' }, () => Promise.reject(new Error('Redis is full'))).catch(() => {})
  expect(await said()).toEqual([])
})

test('a job says which order it is for, once the definitions say what an order is', async () => {
  const payload = { orderId: 'o_1', amount: 12 }
  await dispatch({ jobs: [{ ...jobs[0], payload }], queue: 'mail' })
  await readDefinitions({ definitions: () => defineEntity('order', {}) } as never)
  await dispatch({ jobs: [{ ...jobs[0], payload }], queue: 'mail' })
  expect((await said()).map((one) => (one as Record<string, unknown>)['task.key'])).toEqual([undefined, 'order:o_1'])
})

/** The job as the queue keeps it: written in its database, and read again by a worker of another process. */
const kept = <T>(job: T): T => JSON.parse(JSON.stringify(job)) as T
const execute = (job: object, work: () => Promise<unknown>) => {
  const message = { job, queue: 'mail', status: 'completed', error: undefined as Error | undefined }
  return tracingChannel('boringqueue.job.execute')
    .tracePromise(async () => {
      try {
        await work()
      } catch (error) {
        Object.assign(message, { status: 'retrying', error })
      }
    }, message)
}

test('a job and what is said in it know who asked, and for which customer, at each try', async () => {
  const events: Heard[] = []
  listenTo((event) => void events.push(event))
  connectEvents({ url: there.url.href, service: 'shop', environment: 'test' })
  const customer = vigie.context({ customerId: text(), plan: choice(['free', 'team']) })
  const { bank } = { bank: vigie.events('bank', { answered: event({ result: text() }) }) }
  const job = { id: 'b7', name: 'TakePayment', payload: {}, attempts: 0, createdAt: Date.now() }
  let request = ''
  await trace.getTracer('app').startActiveSpan('POST /pay', async (span) => {
    request = span.spanContext().traceId
    await runWithEvent({ operation: 'orders.pay', user: { id: 'u1' } }, async () => {
      customer.set({ customerId: 'c1', plan: 'team' })
      await dispatch({ jobs: [job], queue: 'mail' })
    })
    span.end()
  })
  await execute(kept(job), async () => {
    throw Object.assign(new RangeError('Bank gone'), { code: 'E_BANK' })
  })
  await execute({ ...kept(job), attempts: 1 }, async () => {
    await Bun.sleep(1)
    bank.answered.emit({ result: 'accepted' })
  })
  // The worker is not left inside the run.
  expect(trace.getActiveSpan()).toBeUndefined()
  for (let i = 0; i < 50 && events.length < 5; i++) await Bun.sleep(5)
  const runs = events.filter(({ task, action }) => task && !action)
  const cause = { trace_id: request, root_id: request }
  expect(runs).toMatchObject([
    { outcome: 'failed', cause, customerId: 'c1', plan: 'team', user: { id: 'u1' }, task: { attempt: 1 }, error: { name: 'RangeError', message: 'Bank gone', code: 'E_BANK', stack: expect.stringContaining('queue.test.ts') } },
    { outcome: 'succeeded', cause, customerId: 'c1', plan: 'team', task: { attempt: 2 } },
  ])
  const said = events.find(({ operation }) => operation === 'bank.answered')!
  expect(said).toMatchObject({ 'vigie.is': 'event', result: 'accepted', 'run.kind': 'TakePayment', 'run.id': 'b7', 'run.attempt': 2, 'run.queue': 'mail', 'cause.trace_id': request, 'user.id': 'u1', traceId: runs[1]!.traceId })
  // Each try has a trace of its own, so what it does is found from its page.
  expect(new Set([request, ...runs.map(({ traceId }) => traceId)]).size).toBe(3)
  expect((await spans.forceFlush(), sent.getFinishedSpans()).filter(({ name }) => name === 'task TakePayment').map(({ status, attributes }) => [attributes['task.attempt'], status.message])).toEqual([[1, 'Bank gone'], [2, undefined]])
  // One that carried `task` would be one more run of that job.
  expect(said).not.toHaveProperty('task')
})

test('a job that says it was refused stays refused, and fails as the queue says', async () => {
  const events: Heard[] = []
  listenTo((event) => void events.push(event))
  await execute({ id: 'c1', name: 'StoreResult', payload: {}, attempts: 0 }, async () => {
    useLogger()!.set({ outcome: 'denied', reason: 'ACCOUNT_MISMATCH' })
    throw new Error('Another account')
  })
  const ended = () => events.find(({ action }) => !action)
  for (let i = 0; i < 50 && !ended(); i++) await Bun.sleep(5)
  expect(ended()).toMatchObject({ level: 'warn', outcome: 'denied', reason: 'ACCOUNT_MISMATCH', taskOutcome: { type: 'RETRY', code: 'ACCOUNT_MISMATCH' } })
  expect(ended()!.error).toBeUndefined()
})
