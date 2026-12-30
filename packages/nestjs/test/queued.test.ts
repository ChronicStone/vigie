import 'reflect-metadata'
import { afterEach, expect, test } from 'bun:test'
import { context, trace } from '@opentelemetry/api'
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks'
import { TracerProvider, InMemorySpanExporter, SimpleSpanProcessor } from '@opentelemetry/sdk-trace'
import { weFollow } from '@vigiejs/sdk/app'
import { defineEntity } from '@vigiejs/sdk'
import { readDefinitions } from '../src/definitions.ts'
import { watchQueues } from '../src/queued.ts'

const sent = new InMemorySpanExporter()
// The tests of the other packages run in this process, and the first provider given is kept.
for (const each of [context, trace]) each.disable()
context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable())
const spans = new SimpleSpanProcessor({ exporter: sent })
trace.setGlobalTracerProvider(new TracerProvider({ spanProcessors: [spans] }))
weFollow(true)
afterEach(() => sent.reset())

class Shipping {
  made = 0
  constructor(readonly name = 'shipping') {}
  async add(_name: string, data: unknown, opts: { delay?: number; jobId?: string } = {}) {
    if (data === 'full') throw new Error('Redis is full')
    return { id: opts.jobId ?? String(++this.made), data, delay: opts.delay ?? 0, timestamp: 1_798_000_000_000 }
  }
  /** That of BullMQ does not go through add(). */
  async addBulk(jobs: { name: string; data: unknown }[]) {
    return jobs.map(({ data }) => ({ id: String(++this.made), data, delay: 0, timestamp: 1_798_000_000_000 }))
  }
}
class ShipParcel {}
Reflect.defineMetadata('bullmq:processor_metadata', { name: 'shipping' }, ShipParcel)

const queue = new Shipping()
watchQueues([{ metatype: ShipParcel, instance: new ShipParcel() }, { metatype: null, instance: queue }, { metatype: null, instance: null }, { instance: { name: 'config', add: 1 } }])
const said = async () => (await spans.forceFlush(), sent.getFinishedSpans().flatMap((span) => span.events.map(({ name, attributes, time }) => ({ on: span.name, name, ...attributes, at: time[0] }))))

test('a request says which jobs it put in a queue, by the name their processor has', async () => {
  await trace.getTracer('app').startActiveSpan('POST /pay', async (span) => {
    expect(await queue.add('label', {})).toMatchObject({ id: '1' })
    await queue.addBulk([{ name: 'label', data: {} }, { name: 'label', data: {} }])
    span.end()
  })
  expect(await said()).toEqual(['shipping:1', 'shipping:2', 'shipping:3'].map((id) => ({ on: 'POST /pay', name: 'task.recorded', 'task.id': id, 'task.kind': 'ShipParcel', 'task.queue': 'shipping', at: 1_798_000_000 })))
})

test('one put off says until when, and outside a request it has a span of its own', async () => {
  await queue.add('label', {}, { delay: 60_000, jobId: 'order-7' })
  expect(await said()).toMatchObject([{ on: 'shipping add', 'task.id': 'order-7', 'task.runAt': new Date(1_798_000_060_000).toISOString() }])
})

test('a queue that refuses says so to the app, and nothing was recorded', async () => {
  await expect(queue.add('label', 'full')).rejects.toThrow('Redis is full')
  expect(await said()).toEqual([])
})

test('a queue whose worker is another app goes by its own name', async () => {
  const mail = new Shipping('mail')
  watchQueues([{ instance: mail }, { instance: mail }])
  await mail.add('welcome', {})
  expect(await said()).toMatchObject([{ 'task.id': 'mail:1', 'task.kind': 'mail' }])
})

test('a job says which order it is for, once the definitions say what an order is', async () => {
  await queue.add('label', { orderId: 'o_1' })
  await readDefinitions({ definitions: () => defineEntity('order', {}) } as never)
  await queue.add('label', { orderId: 'o_1' })
  await queue.addBulk([{ name: 'label', data: { orderId: 'o_2' } }, { name: 'label', data: {} }])
  expect((await said()).map((one) => (one as Record<string, unknown>)['task.key'])).toEqual([undefined, 'order:o_1', 'order:o_2', undefined])
})
