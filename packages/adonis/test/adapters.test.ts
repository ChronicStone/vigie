import { expect, spyOn, test } from 'bun:test'
import { tracingChannel } from 'node:diagnostics_channel'
import { createMemoryAdapter, defineTasks, OutboxService, OutboxWorker, taskDone, taskSkip } from 'adonis-outbox/core'
import { checkAdapter, type Fixtures } from '@vigiejs/sdk/adapter/check'
import { recordOutbox } from '../src/outbox.ts'
import { recordQueue } from '../src/queue.ts'

const US = { name: '@vigiejs/adonis', version: 1 }

const made = new Map<string, (service: unknown) => void>()
const app = { container: { make: async () => ({ on() {} }), resolving: (name: string, then: (service: unknown) => void) => made.set(name, then) } }
await recordOutbox(app as never)
recordQueue()

test('what is said of adonis-outbox passes the check of adapters', async () => {
  const said = spyOn(console, 'warn').mockImplementation(() => {})
  let next = 0
  /** Each has an outbox of its own, with the package itself. */
  async function play(work: (task: { attempts: number }) => unknown, tries = 1, attempts = 5, adapter = createMemoryAdapter()) {
    const registry = defineTasks()({ mail: { handler: (async (task: never) => (await work(task)) ?? taskDone()) as never, retryLadderMs: Array.from({ length: attempts - 1 }, () => 1), maxAttempts: attempts } } as never)
    const config = { registry, adapter, telemetry: { log: () => {} } }
    const outbox = new OutboxService(config as never) as OutboxService<any>
    const worker = new OutboxWorker(config as never) as OutboxWorker<any>
    made.get('outbox')!(outbox)
    await outbox.record({ kind: 'mail', key: `o_${next++}`, createdBy: 'test' } as never)
    for (let i = 0; i < tries; i++) await worker.processDue({ limit: 1, now: new Date(Date.now() + i * 3_600_000) })
  }
  const breaks = () => { throw new Error('busy') }
  // Two of one outbox: it counts its tasks from one.
  const shared = createMemoryAdapter()
  const fixtures: Fixtures = {
    done: () => play(() => {}),
    failedThenDone: () => play(({ attempts }) => void (attempts === 0 && breaks()), 2),
    failedForGood: () => play(breaks, 1, 1),
    refused: () => play(() => taskSkip('NOTHING_TO_DO')),
    // It holds the task until something else happens, which is no try again: it is skipped until then.
    putOff: 'cannot',
    noCause: () => play(() => {}),
    twoAtOnce: () => play(() => Bun.sleep(2), 1, 5, shared),
    vigieThrows: async () => { let ran = 0; await play(() => void ran++); return ran },
    stopped: async () => {
      const task = { id: 't', kind: 'mail', key: 'k', payload: {}, standing: false, subjectType: null, subjectId: null, runAt: new Date(), attempts: 0, runs: 0, consecutiveFailures: 0, causedBy: null, workerId: 'w' }
      void tracingChannel('adonis_outbox.task.execute').tracePromise(() => new Promise(() => {}), { task, workerId: 'w' })
    },
    unknown: 'cannot',
  }
  const checked = await checkAdapter(US, fixtures)
  said.mockRestore()
  expect(checked).toHaveLength(10)
})

test('what is said of @adonisjs/queue passes the check of adapters', async () => {
  const said = spyOn(console, 'warn').mockImplementation(() => {})
  let next = 0
  type Job = { id: string; name: string; payload: object; attempts: number; createdAt?: number; traceContext?: object }
  /** As @boringnode/queue does it: it says on two channels what it was given, and what it runs. */
  async function play(work: (attempt: number) => unknown, most = 1, knows = true) {
    const job: Job = { id: `j${next++}`, name: 'SendInvoice', payload: {}, attempts: 0, ...(knows ? { createdAt: Date.now() } : {}) }
    await tracingChannel('boringqueue.job.dispatch').tracePromise(async () => {}, { jobs: [job], queue: 'mail' })
    // Another process reads it again from its database.
    let kept = JSON.parse(JSON.stringify(job)) as Job
    for (; kept.attempts < most; kept = { ...kept, attempts: kept.attempts + 1 }) {
      const message = { job: kept, queue: 'mail', status: 'completed', error: undefined as unknown }
      let failed = false
      await tracingChannel('boringqueue.job.execute').tracePromise(async () => {
        try { await work(kept.attempts) } catch (error) { Object.assign(message, { error, status: kept.attempts + 1 < most ? 'retrying' : 'failed' }); failed = true }
      }, message)
      if (!failed) break
    }
  }
  const breaks = () => { throw new Error('busy') }
  const checked = await checkAdapter(US, {
    done: () => play(() => {}),
    failedThenDone: () => play((attempt) => void (attempt === 0 && breaks()), 2),
    failedForGood: () => play(breaks),
    refused: 'cannot',
    putOff: 'cannot',
    noCause: () => play(() => {}),
    twoAtOnce: () => play(() => Bun.sleep(2)),
    vigieThrows: async () => { let ran = 0; await play(() => void ran++); return ran },
    stopped: () => void tracingChannel('boringqueue.job.execute').tracePromise(() => new Promise(() => {}), { job: { id: 'left', name: 'SendInvoice', payload: {}, attempts: 0 }, queue: 'mail' }),
    unknown: async () => (await play(() => {}, 1, false), ['wait']),
  })
  said.mockRestore()
  expect(checked).toHaveLength(10)
})
