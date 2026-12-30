import 'reflect-metadata'
import { afterAll, afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { Controller, Inject, Module } from '@nestjs/common'
import { DiscoveryService, ModulesContainer, NestFactory } from '@nestjs/core'
import { ClientsModule, EventPattern, Payload, Transport } from '@nestjs/microservices'
import { ClientProxyTransport, NonRetryableMessageError, OnOutboxMessage, Outbox, OutboxDeadLetters, OutboxInbox, OutboxModule, OutboxRelay, OutboxStorage, type OutboxHandlerContext, type OutboxMessage, type OutboxModuleOptions } from '@nestjs/outbox'
import { fromPg, PostgresOutboxStore } from '@nestjs/outbox/postgres'
import { context, trace } from '@opentelemetry/api'
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks'
import { InMemorySpanExporter, SimpleSpanProcessor, TracerProvider } from '@opentelemetry/sdk-trace'
import { weFollow } from '@vigiejs/sdk/app'
import { type Heard, listenTo } from '../../../test/fixtures/heard.ts'
import { Pool } from 'pg'
import { event, text, defineEntity, defineJob, vigie } from '@vigiejs/sdk'
import { shared } from '@vigiejs/sdk/runtime'
import { runWithEvent, skipRun, useLogger, VigieModule, VigieJob } from '../index.ts'
import { readDefinitions } from '../src/definitions.ts'
import { allowsPresses, pressing, sayPresses, stopSaying } from '../src/press.ts'

const exported = new InMemorySpanExporter()
// The tests of the other packages run in this process, and the first provider given is kept.
for (const each of [context, trace]) each.disable()
context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable())
const processor = new SimpleSpanProcessor({ exporter: exported })
trace.setGlobalTracerProvider(new TracerProvider({ spanProcessors: [processor] }))
weFollow(true)

const DATABASE = process.env.VIGIE_TEST_APP_DB
const pool = DATABASE ? new Pool({ connectionString: DATABASE }) : undefined
/** One for all the tests, as an app has. Each test has topics and ids of its own. */
const schema = `outbox_${process.pid}`
afterAll(async () => {
  await pool?.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
  await pool?.end()
  for (const each of [context, trace]) each.disable()
})

/** Without a Vigie, nothing is read of a queue. */
const there = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => Response.json({}) })
afterAll(() => void there.stop(true))
type Any = Record<string, any>
const freePort = () => {
  const probe = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response() })
  const { port } = probe
  void probe.stop(true)
  return port!
}
let events: (Heard & Any)[] = []
let open: { close: () => Promise<void> }[] = []
/** What the handlers of `order.paid` do in this test. */
let mail: (payload: Any, ctx: OutboxHandlerContext) => unknown
let stock: typeof mail

beforeEach(async () => {
  await processor.forceFlush()
  exported.reset()
  mail = stock = () => {}
})
afterEach(async () => {
  for (const app of open.splice(0)) await app.close()
  await pool?.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
})

/** What `@Decorator` before a method compiles to. Bun has only those of the standard, and Nest the older ones. */
const decorate = (of: { prototype: object }, method: string, ...decorators: MethodDecorator[]) =>
  Object.defineProperty(of.prototype, method, (Reflect as Any).decorate(decorators, of.prototype, method, Object.getOwnPropertyDescriptor(of.prototype, method)))
// Nor does it apply those of a parameter, which the build does.
for (const [at, token] of [DiscoveryService, ModulesContainer].entries()) Inject(token)(VigieModule, undefined, at)
const moduleOf = (metadata: Parameters<typeof Module>[0]) => {
  class AppModule {}
  Module(metadata)(AppModule)
  return AppModule
}

class Mailer {
  send(payload: Any, ctx: OutboxHandlerContext) {
    return mail(payload, ctx)
  }
}
class Stock {
  take(payload: Any, ctx: OutboxHandlerContext) {
    return stock(payload, ctx)
  }
}
class Archive {
  keep(payload: Any, ctx: OutboxHandlerContext) {
    return stock(payload, ctx)
  }
}
decorate(Mailer, 'send', OnOutboxMessage(['order.paid', 'order.sent'], { consumer: 'mailer' }) as MethodDecorator)
decorate(Stock, 'take', OnOutboxMessage('order.paid', { consumer: 'stock' }) as MethodDecorator)
decorate(Archive, 'keep', VigieJob('orders.archive', { integration: 'coldstore' }), OnOutboxMessage('order.sent', { consumer: 'archive', inbox: false }) as MethodDecorator)

type Kind = 'memory' | 'postgres'
type Start = { options?: OutboxModuleOptions & Any; handlers?: any[]; vigie?: boolean; imports?: any[] }
async function start(kind: Kind, { options, handlers = [], vigie = true, imports = [] }: Start = {}) {
  const store = { provide: 'STORE', inject: [OutboxStorage], useFactory: (storage: OutboxStorage) => new PostgresOutboxStore({ executor: fromPg(pool!), schema }, storage) }
  const AppModule = moduleOf({
    imports: [...(vigie ? [VigieModule.forRoot({ url: there.url.href, service: 'shop', pretty: false })] : []), ...imports, OutboxModule.forRoot({ relay: { enabled: false }, retry: { attempts: 3, backoff: () => 0 }, ...options } as never)],
    providers: [...handlers, ...(kind === 'postgres' ? [store] : [])],
  })
  const app = await NestFactory.createApplicationContext(AppModule, { logger: false })
  open.push(app)
  events = []
  // How it stands is said by itself, each minute.
  listenTo((event) => void (event.action === 'outbox.stands' || events.push(event)))
  const [outbox, relay, letters, storage, inbox] = [Outbox, OutboxRelay, OutboxDeadLetters, OutboxStorage, OutboxInbox].map((part) => app.get(part as never)) as [Outbox, OutboxRelay, OutboxDeadLetters, OutboxStorage, OutboxInbox]
  return { app, outbox, relay, letters, inbox, store: storage.messages as Any, inTransaction: (work: (tx: any) => Promise<unknown>) => inTransaction(kind, storage.messages, work) }
}
async function inTransaction(kind: Kind, memory: Any, work: (tx: any) => Promise<unknown>) {
  if (kind === 'memory') return memory.transaction(work)
  const client = await pool!.connect()
  try {
    await client.query('BEGIN')
    const result = await work(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}
/** The time of what waits comes, or its lease runs out, at once. */
const nowComes = (kind: Kind, store: Any, what: 'available_at' | 'lease_until') => {
  if (kind === 'postgres') return pool!.query(`UPDATE ${schema}.messages SET ${what} = 0`)
  for (const row of store.rows) Object.assign(row, what === 'lease_until' ? { leaseUntil: 0 } : { message: { ...row.message, availableAt: 0 } })
}
async function until(true_: () => Promise<boolean>) {
  for (const started = Date.now(); !(await true_()) && Date.now() - started < 10_000; ) await Bun.sleep(50)
}
const inRequest = (name: string, work: () => Promise<unknown>) => trace.getTracer('app').startActiveSpan(name, async (span) => (await work(), span.end(), span.spanContext()))
const ended = () => events.filter(({ task, action }) => (task as Any | undefined)?.kind && !action)
const began = () => events.filter(({ action }) => action === 'task.started')
const spans = async () => (await processor.forceFlush(), exported.getFinishedSpans())
const recorded = async () => (await spans()).flatMap((span) => span.events.filter(({ name }) => name === 'task.recorded').map(({ attributes }) => ({ on: span.name, trace: span.spanContext().traceId, ...attributes })))
const paid = { topic: 'order.paid', payload: { order: 'o_1' } }

for (const kind of ['memory', ...(pool ? ['postgres'] : [])] as Kind[])
  describe(`@nestjs/outbox, ${kind}`, () => {
    test('a message is one run: its request, its wait, its handlers as steps, and their work under them', async () => {
      const { outbox, relay, inTransaction } = await start(kind, { handlers: [Mailer, Stock] })
      mail = async () => {
        await Bun.sleep(5)
        trace.getTracer('app').startSpan('SMTP').end()
      }
      let id = ''
      const request = await inRequest('POST /orders', () => inTransaction(async (tx) => ({ id } = await outbox.add(tx, { ...paid, key: 'order:o_1' }))))
      expect(events).toEqual([])
      await relay.runOnce()

      expect(began()).toMatchObject([{ operation: 'task.order.paid', task: { id, attempt: 1, key: 'order:o_1' } }])
      expect(ended()).toMatchObject([{ operation: 'order.paid', outcome: 'succeeded', task: { id, kind: 'order.paid', attempt: 1, key: 'order:o_1' }, inbox: { messageId: id, duplicate: false } }])
      expect(ended()[0]!.task).not.toHaveProperty('payload')
      expect(ended()[0]!.outbox).toBeUndefined()
      expect((ended()[0]!.task as Any).waitMs).toBeWithin(0, 5_000)
      expect(ended()[0]!.durationMs).toBeGreaterThanOrEqual(4)

      const all = await spans()
      const [run, mailer, smtp] = ['task order.paid', 'mailer', 'SMTP'].map((name) => all.find((span) => span.name === name)!)
      expect(all.filter(({ name }) => name === 'stock')).toHaveLength(1)
      expect(run!.parentSpanContext).toBeUndefined()
      expect(mailer!.parentSpanContext?.spanId).toBe(run!.spanContext().spanId)
      expect(smtp!.parentSpanContext?.spanId).toBe(mailer!.spanContext().spanId)
      expect(ended()[0]!.traceId).toBe(run!.spanContext().traceId)
      expect(await recorded()).toEqual([{ on: 'outbox add', trace: request.traceId, 'task.id': id, 'task.kind': 'order.paid', 'task.key': 'order:o_1' }])
    })

    test('a dead letter is queued again or deleted from Vigie, which names who did it and why', async () => {
      const { app, outbox, relay, letters, inTransaction } = await start(kind, { options: { retry: { attempts: 1 } } as never, handlers: [Mailer] })
      const said: Any[] = []
      const providers = [app.get(OutboxDeadLetters), (relay as Any).transport ?? {}].map((instance) => ({ instance }))
      sayPresses(providers, false, (one) => void said.push(one))
      await until(async () => said.length > 0)
      expect(said.splice(0)[0]!.stands.presses).toEqual([])
      sayPresses(providers, true, (one) => void said.push(one))
      mail = () => { throw new Error('No address') }
      let id = ''
      await inTransaction(async (tx) => ({ id } = await outbox.add(tx, { ...paid, topic: 'order.sent' })))
      const ask = (act: string, of = id) => pressing({ act, id: of, reason: 'The address is there', seen: 1 }, { id: 'u_1' })
      expect(await ask('requeue')).toEqual({ refused: 'It is no dead letter any more.', gone: true })
      await relay.runOnce()
      expect(await letters.get(id)).toBeDefined()
      await until(async () => said.length > 0)
      stopSaying()
      expect(said[0]!.stands).toMatchObject({ kinds: [], presses: [{ can: { requeue: ['failed'], purge: ['failed'] }, kinds: ['order.sent'] }] })

      events = []
      expect(await ask('requeue')).toEqual({ done: true })
      expect(events).toMatchObject([{ action: 'task.requeued', user: { id: 'vigie:u_1' }, task: { id, kind: 'order.sent' }, taskOutcome: { reason: 'The address is there' } }])
      expect(await letters.get(id)).toBeUndefined()
      await relay.runOnce()
      events = []
      expect(await ask('purge')).toEqual({ done: true })
      expect(events).toMatchObject([{ action: 'task.ignored', user: { id: 'vigie:u_1' }, task: { id } }])
      for (const act of ['cancel', 'run-now', 'constructor']) expect(await ask(act)).toMatchObject({ refused: expect.stringContaining('does not know') })
    })

    test('one that is rolled back never existed', async () => {
      const { outbox, inTransaction } = await start(kind)
      await inTransaction(async (tx) => {
        await outbox.add(tx, paid)
        throw new Error('No stock')
      }).catch(() => {})
      await Bun.sleep(1_200)
      expect(await recorded()).toEqual([])
      expect(events).toEqual([])
    })

    test('those put off wait once they are committed, said together, and once only', async () => {
      const { outbox, relay, store, inTransaction } = await start(kind, { handlers: [Mailer] })
      let ids: string[] = []
      const request = await inRequest('POST /orders', () =>
        inTransaction(async (tx) => {
          ids = (await outbox.add(tx, [paid, paid].map((one) => ({ ...one, topic: 'order.sent', delay: '1h' as never })))).map(({ id }) => id)
          await Bun.sleep(100)
        }),
      )
      expect(await recorded()).toEqual([])
      await until(async () => (await recorded()).length > 0)
      const said = await recorded()
      expect(said).toMatchObject(ids.map((id) => ({ on: 'outbox add', trace: request.traceId, 'task.id': id, 'task.kind': 'order.sent' })))
      expect(new Date(String((said[0] as Any)['task.runAt'])).getTime()).toBeWithin(Date.now(), Date.now() + 3_600_000)
      await nowComes(kind, store, 'available_at')
      await relay.runOnce()
      expect(ended()).toHaveLength(2)
      expect(await recorded()).toHaveLength(2)
      expect(await store.stats(Date.now())).toMatchObject({ pending: 0 })
    })

    test('its headers say which request it comes from, for a relay in another app, and its payload is what was given', async () => {
      const { outbox, relay, inTransaction } = await start(kind, { handlers: [Mailer] })
      let got: OutboxMessage | undefined
      mail = (_, { message }) => void (got = message)
      let id = ''
      const request = await inRequest('POST /orders', () => inTransaction(async (tx) => ({ id } = await outbox.add(tx, { topic: 'order.sent', payload: { a: 1 }, headers: { tenant: 'fr' } }))))
      await relay.runOnce()
      expect(got).toMatchObject({ payload: { a: 1 }, headers: { tenant: 'fr', traceparent: `00-${request.traceId}-${request.spanId}-01` } })
      expect(await recorded()).toMatchObject([{ trace: request.traceId, 'task.id': id }])
    })

    test('a failure is a try that goes on, then a dead letter with its reason, and one let go again leaves the failed ones', async () => {
      const { outbox, relay, letters, store, inTransaction } = await start(kind, { handlers: [Mailer], options: { retry: { attempts: 2, backoff: () => 60_000 } } })
      mail = () => {
        throw Object.assign(new RangeError('Mailbox full'), { code: 'MAILBOX_FULL' })
      }
      let id = ''
      await inTransaction(async (tx) => ({ id } = await outbox.add(tx, { topic: 'order.sent', payload: {} })))
      await relay.runOnce()
      await relay.runOnce()
      expect(ended()).toHaveLength(1)
      await nowComes(kind, store, 'available_at')
      await relay.runOnce()
      const [first, second] = ended() as [Any, Any]
      expect(first).toMatchObject({ outcome: 'failed', task: { id, attempt: 1 }, taskOutcome: { type: 'RETRY', code: 'MAILBOX_FULL', reason: 'Mailbox full' }, error: { name: 'RangeError', message: 'Mailbox full', code: 'MAILBOX_FULL', stack: expect.stringContaining('outbox.test.ts') } })
      expect(new Date(first.task.retryAt).getTime() - new Date(first.timestamp).getTime()).toBeWithin(59_000, 60_001)
      expect(second).toMatchObject({ outcome: 'failed', task: { id, attempt: 2 }, taskOutcome: { type: 'FAILED', code: 'MAILBOX_FULL' }, outbox: { deadLetter: 'exhausted' } })
      expect(second.task).not.toHaveProperty('retryAt')

      mail = () => {}
      events = []
      await runWithEvent({ operation: 'POST /admin/requeue', user: { id: 'u_ada' } }, () => letters.requeue(id))
      expect(ended()).toEqual([])
      expect(events[0]).toMatchObject({ operation: 'order.sent', user: { id: 'u_ada' }, outcome: 'skipped', task: { id }, taskOutcome: { type: 'REQUEUED' } })
      await relay.runOnce()
      expect(ended().at(-1)).toMatchObject({ outcome: 'succeeded', task: { id, attempt: 1 } })
    })

    test('one refused at once is a dead letter at its first try, and purging it says who gave it up', async () => {
      const { outbox, relay, letters, inTransaction } = await start(kind, { handlers: [Mailer, Stock] })
      mail = stock = () => {
        throw new NonRetryableMessageError('No such order')
      }
      let id = ''
      await inTransaction(async (tx) => ({ id } = await outbox.add(tx, paid)))
      await relay.runOnce()
      expect(ended()).toMatchObject([{ outcome: 'failed', taskOutcome: { type: 'FAILED' }, outbox: { deadLetter: 'rejected' }, task: { attempt: 1 } }])
      expect(await letters.purge('another')).toBe(0)
      expect(events).toHaveLength(2)
      expect(await letters.purge([id])).toBe(1)
      expect(events.at(-1)).toMatchObject({ task: { id }, taskOutcome: { type: 'IGNORED' } })
    })

    test('one whose handler says it was refused stays refused, and is a dead letter all the same', async () => {
      const { outbox, relay, inTransaction } = await start(kind, { handlers: [Mailer] })
      mail = () => {
        useLogger().set({ outcome: 'denied', reason: 'ACCOUNT_MISMATCH' })
        throw new NonRetryableMessageError('Another account')
      }
      await inTransaction((tx) => outbox.add(tx, paid))
      await relay.runOnce()
      expect(ended()).toMatchObject([{ level: 'warn', outcome: 'denied', reason: 'ACCOUNT_MISMATCH', taskOutcome: { type: 'FAILED', code: 'ACCOUNT_MISMATCH' }, outbox: { deadLetter: 'rejected' } }])
      expect(ended()[0]!.error).toBeUndefined()
    })

    test('when several handlers fail, the run says why for each, and the one that worked is not run again', async () => {
      const { outbox, relay, inTransaction } = await start(kind, { handlers: [Mailer, Stock] })
      const did: string[] = []
      mail = () => void did.push('mail')
      stock = () => {
        did.push('stock')
        if (did.length < 3) throw new Error('Warehouse closed')
      }
      await inTransaction((tx) => outbox.add(tx, paid) as Promise<unknown>)
      await relay.runOnce()
      await relay.runOnce()
      expect(did.toSorted()).toEqual(['mail', 'stock', 'stock'])
      // The mailer had it already, and the run did something all the same.
      expect(ended()).toMatchObject([{ outcome: 'failed', taskOutcome: { type: 'RETRY', reason: 'Warehouse closed' } }, { outcome: 'succeeded', inbox: { consumer: 'mailer', duplicate: true } }])
      expect((await spans()).filter(({ attributes }) => attributes['inbox.duplicate'])).toMatchObject([{ name: 'mailer' }])

      mail = stock = () => {
        throw new Error('Down')
      }
      await inTransaction((tx) => outbox.add(tx, paid) as Promise<unknown>)
      await relay.runOnce()
      expect(ended().at(-1)).toMatchObject({ taskOutcome: { reason: '2 handlers failed for "order.paid": Down; Down' } })
    })

    test('a message delivered twice is seen as a duplicate, with nothing asked of the app', async () => {
      const { outbox, relay, store, inTransaction } = await start(kind, { handlers: [Mailer] })
      let did = 0
      mail = () => void did++
      let id = ''
      await inTransaction(async (tx) => ({ id } = await outbox.add(tx, { topic: 'order.sent', payload: {} })))
      const { markPublished } = store
      store.markPublished = async () => {
        throw new Error('Connection lost')
      }
      await relay.runOnce()
      // Done, and not written down: the outbox said nothing, and this is no end of the run.
      expect(ended()).toEqual([])
      expect(events.at(-1)).toMatchObject({ action: 'task.lost', level: 'warn', lost: { task: id } })
      store.markPublished = markPublished
      await nowComes(kind, store, 'lease_until')
      await relay.runOnce()
      expect(did).toBe(1)
      expect(ended()).toMatchObject([{ outcome: 'skipped', taskOutcome: { type: 'SKIPPED', code: 'DUPLICATE' }, inbox: { consumer: 'mailer', messageId: id, duplicate: true } }])
    })

    test('a relay that lost its lease does not count: the try is that of the one that has it', async () => {
      const { outbox, relay, store, inTransaction } = await start(kind, { handlers: [Mailer] })
      let id = ''
      await inTransaction(async (tx) => ({ id } = await outbox.add(tx, { topic: 'order.sent', payload: {} })))
      let taken = false
      mail = async () => {
        if (taken) return
        taken = true
        await nowComes(kind, store, 'lease_until')
        await store.claim({ owner: 'another', now: Date.now(), leaseMs: 1, limit: 1 })
      }
      await relay.runOnce()
      expect(ended()).toEqual([])
      expect(events.filter(({ action }) => action === 'task.lost')).toMatchObject([{ lost: { task: id } }])
      await Bun.sleep(5)
      await relay.runOnce()
      expect(ended()).toMatchObject([{ task: { id, attempt: 1 } }])
    })

    test('what one blocks behind it, by its key, is not taken and not lost', async () => {
      const { outbox, relay, inTransaction } = await start(kind, { handlers: [Mailer], options: { retry: { attempts: 5, backoff: () => 60_000 } } })
      mail = () => {
        throw new Error('Down')
      }
      const add = (key: string) => inTransaction((tx) => outbox.add(tx, { topic: 'order.sent', payload: {}, key }) as Promise<unknown>)
      for (const key of ['c_1', 'c_1', 'ada@shop.test']) await add(key)
      await relay.runOnce()
      expect(ended().map(({ task }) => (task as Any).key).toSorted()).toEqual(['c_1', undefined])
      await until(async () => (await recorded()).length > 2)
      // All three are known: two failed and are tried again, and the one behind only waits.
      expect(await recorded()).toHaveLength(3)
      expect(JSON.stringify([events, await recorded()])).not.toContain('ada@')
    })

    test('a method with a name of its own is a step of the same run, and can say it had nothing to do', async () => {
      const { outbox, relay, inTransaction } = await start(kind, { handlers: [Archive] })
      stock = () => skipRun('TOO_YOUNG')
      await inTransaction((tx) => outbox.add(tx, { topic: 'order.sent', payload: {} }) as Promise<unknown>)
      await relay.runOnce()
      expect(ended()).toMatchObject([{ task: { kind: 'order.sent', integration: 'coldstore' }, outcome: 'skipped', taskOutcome: { code: 'TOO_YOUNG' } }])
      expect((await spans()).map(({ name }) => name)).toContain('orders.archive')
    })

    test('exactly once in the own transaction of the handler: the second time is a duplicate too', async () => {
      const { outbox, relay, inbox, inTransaction } = await start(kind, { handlers: [Archive] })
      let id = ''
      await inTransaction(async (tx) => ({ id } = await outbox.add(tx, { topic: 'order.sent', payload: {} })))
      await inTransaction((tx) => inbox.processInTransaction(tx, 'archive', id, () => 1) as Promise<unknown>)
      expect(events).toMatchObject([{ operation: 'inbox.processed', inbox: { consumer: 'archive', messageId: id, duplicate: false } }])
      stock = (_, ctx) => inTransaction((tx) => ctx.processInTransaction(tx, () => 1) as Promise<unknown>)
      await relay.runOnce()
      expect(ended()).toMatchObject([{ outcome: 'skipped', taskOutcome: { code: 'DUPLICATE' } }])
    })

    test('to another app: handed over by name, under a trace that a broker can carry', async () => {
      let within: string | undefined
      const kafka = { publish: async () => void (within = trace.getActiveSpan()?.spanContext().traceId) }
      const mq = {
        publish: async () => {
          throw new Error('Queue gone')
        },
      }
      const { outbox, relay, inTransaction } = await start(kind, { handlers: [Mailer], options: { transports: { kafka, mq }, route: ({ topic }: OutboxMessage) => ({ a: 'kafka', b: 'mq', c: 'nowhere' })[topic] ?? 'local' } })
      await inTransaction((tx) => outbox.add(tx, ['a', 'b', 'c', 'order.sent'].map((topic) => ({ topic, payload: {} }))) as Promise<unknown>)
      await relay.runOnce()
      expect(ended().toSorted((x, y) => String(x.operation).localeCompare(String(y.operation)))).toMatchObject([
        { operation: 'a', message: 'a handed over to kafka', outcome: 'succeeded', outbox: { transport: 'kafka' }, traceId: within },
        { operation: 'b', outcome: 'failed', outbox: { transport: 'mq' }, taskOutcome: { type: 'RETRY', reason: 'Queue gone' } },
        { operation: 'c', outcome: 'failed', outbox: { deadLetter: 'rejected' } },
        { operation: 'order.sent', outcome: 'succeeded' },
      ])
      expect(ended().find(({ operation }) => operation === 'order.sent')).not.toHaveProperty('outbox')
    })

    test('of what it carries, only what the definitions name leaves the app', async () => {
      const { outbox, relay, inTransaction } = await start(kind, { handlers: [Mailer] })
      const payload = { orderId: 'o_1', total: 40, email: 'ada@shop.test' }
      const once = async () => (await inTransaction((tx) => outbox.add(tx, { topic: 'order.sent', payload }) as Promise<unknown>), relay.runOnce())
      // Those of the tests before.
      const nothing = () => void (shared().defined.length = 0)
      await readDefinitions({ definitions: nothing } as never)
      await once()
      const definitions = () => {
        defineEntity('order', {})
        defineJob('order.sent', { title: ({ payload }) => `${payload.total} EUR` })
      }
      await readDefinitions({ definitions } as never)
      await once()
      await readDefinitions({ definitions: nothing } as never)
      const [before, after] = ended().map(({ task }) => task as Any)
      expect(before).not.toHaveProperty('payload')
      expect(after).toMatchObject({ key: 'order:o_1', payload: { total: 40 } })
      expect(JSON.stringify([events, await recorded()])).not.toContain('ada@')
    })

    test('a run and what is said in it know who asked, and for which customer, in another trace and at the second try', async () => {
      const { outbox, relay, store, inTransaction } = await start(kind, { handlers: [Mailer] })
      const customer = vigie.context({ customerId: text() })
      const { sent } = vigie.events('mails', { sent: event({ to: text() }) })
      let tries = 0
      mail = () => {
        if (!tries++) throw new Error('Mail server gone')
        sent.emit({ to: 'desk' })
      }
      const request = await inRequest('POST /pay', () =>
        runWithEvent({ user: { id: 'u1' } }, async () => {
          customer.set({ customerId: 'c1' })
          await inTransaction((tx) => outbox.add(tx, { topic: 'order.sent', payload: {} }) as Promise<unknown>)
        }),
      )
      await relay.runOnce()
      await nowComes(kind, store, 'available_at')
      await relay.runOnce()
      const cause = { trace_id: request.traceId, root_id: request.traceId }
      expect(ended()).toMatchObject([{ outcome: 'failed', cause, customerId: 'c1', user: { id: 'u1' } }, { outcome: 'succeeded', cause, customerId: 'c1' }])
      const run = ended()[1]!
      expect(events.find(({ operation }) => operation === 'mails.sent')).toMatchObject({ to: 'desk', traceId: run.traceId, 'run.kind': 'order.sent', 'run.id': run.task.id, 'run.attempt': 2, 'cause.trace_id': request.traceId, 'user.id': 'u1' })
      expect(events.find(({ operation }) => operation === 'mails.sent')).not.toHaveProperty('task')
    })

    test('a relay that the app made by itself is seen too, by what it says when it ends', async () => {
      const { outbox, store, inTransaction } = await start(kind)
      const own = new OutboxRelay({ store: store as never, transports: { local: { publish: () => Bun.sleep(5) } as never } })
      await inTransaction((tx) => outbox.add(tx, paid) as Promise<unknown>)
      await own.runOnce()
      expect(ended()).toMatchObject([{ operation: 'order.paid', outcome: 'succeeded' }])
      expect(ended()[0]!.durationMs).toBeGreaterThanOrEqual(4)
    })

    test('what Vigie gets wrong never reaches the app', async () => {
      const { outbox, relay, inTransaction } = await start(kind, { handlers: [Mailer] })
      let did = 0
      mail = () => void did++
      const said = spyOn(console, 'warn').mockImplementation(() => {})
      listenTo(() => {
        // Each reason is said once, by its name and its place, and these tests run for each database.
        throw Object.assign(new Error('Ours'), { name: `Ours_${kind}` })
      })
      const message = (await inTransaction((tx) => outbox.add(tx, { topic: 'order.sent', payload: {} }) as Promise<unknown>)) as OutboxMessage
      expect(message.topic).toBe('order.sent')
      expect(await relay.runOnce()).toMatchObject({ claimed: 1, published: 1 })
      expect(did).toBe(1)
      await expect(inTransaction((tx) => outbox.add(tx, { topic: '', payload: {} }) as Promise<unknown>)).rejects.toThrow('needs a topic')
      expect(said).toHaveBeenCalled()
      said.mockRestore()
    })

    test('the loop that looks for work leaves no trace, and the app still starts and stops by itself', async () => {
      const { outbox, app, inTransaction } = await start(kind, { handlers: [Mailer], options: { relay: { pollInterval: 10 } } })
      await inTransaction((tx) => outbox.add(tx, { topic: 'order.sent', payload: {} }) as Promise<unknown>)
      await until(async () => ended().length > 0)
      await Bun.sleep(100)
      expect(ended()).toHaveLength(1)
      await app.close()
      open = []
    })
  })

/** As Drizzle says that a query failed: with the query, and what was in it. */
const queryFailed = () => Object.assign(new Error('Failed query: update "outbox" set "mail" = $1\nparams: ada@shop.example'), { name: 'DrizzleQueryError', code: '57P01' })

test('why a message could not be written down is said, and never with the query', async () => {
  const { outbox, relay, store, inTransaction } = await start('memory', { handlers: [Mailer] })
  let id = ''
  await inTransaction(async (tx) => ({ id } = await outbox.add(tx, paid)))
  store.markPublished = async () => Promise.reject(queryFailed())
  await relay.runOnce()
  expect(events.at(-1)).toMatchObject({ action: 'task.lost', message: 'order.paid ended and its result was not kept: the outbox could not write it down: DrizzleQueryError, 57P01', lost: { task: id } })
  expect(JSON.stringify(events)).not.toMatch(/ada@|update/)
})

test('the end of an outage of the store is said once', async () => {
  const { relay, store } = await start('memory')
  const { claim } = store
  store.claim = async (...args: unknown[]) => (away ? Promise.reject(queryFailed()) : claim.apply(store, args))
  let away = true
  for (let i = 0; i < 3; i++) await relay.runOnce()
  expect(events).toEqual([])
  away = false
  for (let i = 0; i < 2; i++) await relay.runOnce()
  expect(events).toMatchObject([{ action: 'queue.back', message: expect.stringMatching(/^The outbox works again, after \d+ ms: DrizzleQueryError, 57P01$/) }])
})

test('an app with another Outbox of its own is left alone', async () => {
  class Outbox {
    add = () => 'mine'
  }
  const AppModule = moduleOf({ imports: [VigieModule.forRoot({ url: there.url.href, service: 'shop', pretty: false })], providers: [Outbox] })
  const app = await NestFactory.createApplicationContext(AppModule, { logger: false })
  open.push(app)
  const { add } = new Outbox()
  expect(String(app.get(Outbox).add)).toBe(String(add))
})

describe('the app that a message is sent to', () => {
  // Bun listens to `localhost` on ::1 where the machine has it, and calls it on 127.0.0.1.
  const at = { host: '127.0.0.1', port: freePort() }
  let got: unknown
  let handle: (envelope: Any) => unknown

  class Shipping {
    constructor(readonly inbox: OutboxInbox) {}
    async prepare(envelope: Any) {
      got = envelope
      return handle(envelope)
    }
  }
  decorate(Shipping, 'prepare', EventPattern('order.paid'))
  Payload()(Shipping.prototype, 'prepare', 0)
  Reflect.defineMetadata('design:paramtypes', [OutboxInbox], Shipping)
  Controller()(Shipping)

  const own = () => ended().filter(({ operation }) => operation === 'Shipping.prepare')

  test('has a run of its own, caused by the one that sent it, in the trace of the request', async () => {
    const ShippingModule = moduleOf({ imports: [VigieModule.forRoot({ service: 'shipping', pretty: false }), OutboxModule.forRoot({ relay: { enabled: false } })], controllers: [Shipping] })
    const consumer = await NestFactory.createMicroservice(ShippingModule, { transport: Transport.TCP, options: at, logger: false })
    open.push(consumer)
    await consumer.listen()
    handle = (envelope) => consumer.get(OutboxInbox).process('shipping', envelope.id, async () => 1)

    const clients = ClientsModule.register([{ name: 'SHIPPING', transport: Transport.TCP, options: at }])
    const { outbox, relay, store, inTransaction } = await start('memory', { options: { transports: { shipping: ClientProxyTransport('SHIPPING') }, imports: [clients] } })
    const add = () => inTransaction((tx) => outbox.add(tx, { ...paid, id: 'm_1', key: 'order:o_1' }) as Promise<unknown>)
    const request = await inRequest('POST /orders', add)
    await relay.runOnce()
    await until(async () => own().length > 0)
    expect(got).toMatchObject({ id: 'm_1', payload: paid.payload, headers: { traceparent: `00-${request.traceId}-${request.spanId}-01` } })
    expect(own()).toMatchObject([{ outcome: 'succeeded', traceId: request.traceId, task: { id: 'm_1:Shipping.prepare', key: 'order:o_1', causedBy: 'm_1' }, inbox: { consumer: 'shipping', messageId: 'm_1', duplicate: false } }])

    // The broker brings it again.
    expect(await store.stats(Date.now())).toMatchObject({ pending: 0 })
    await add()
    await relay.runOnce()
    await until(async () => own().length > 1)
    expect(own().at(-1)).toMatchObject({ outcome: 'skipped', taskOutcome: { code: 'DUPLICATE' } })
  })
})

test('nothing is allowed unless the app says so, and has the key of its Vigie', () => {
  expect([{}, { allow: { jobs: true } }, { answers: 'vp_x' }, { allow: { jobs: true }, answers: 'vp_x' }].map(allowsPresses)).toEqual([false, false, false, true])
})
