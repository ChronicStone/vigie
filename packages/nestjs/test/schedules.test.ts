import 'reflect-metadata'
import { afterAll, afterEach, beforeEach, expect, test } from 'bun:test'
import { Inject, Module } from '@nestjs/common'
import { DiscoveryService, ModulesContainer, NestFactory } from '@nestjs/core'
import { Cron, Interval, ScheduleModule, SchedulerRegistry, Timeout, type ScheduleModuleOptions } from '@nestjs/schedule'
import { context, trace } from '@opentelemetry/api'
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks'
import { InMemorySpanExporter, SimpleSpanProcessor, TracerProvider } from '@opentelemetry/sdk-trace'
import { weFollow } from '@vigiejs/sdk/app'
import { CronJob } from 'cron'
import { type Heard, listenTo } from '../../../test/fixtures/heard.ts'
import { VigieModule, VigieJob } from '../index.ts'
import { clockOf } from '../src/schedules.ts'

// The tests of the other packages run in this process, and the first provider given is kept.
for (const each of [context, trace]) each.disable()
context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable())
trace.setGlobalTracerProvider(new TracerProvider({ spanProcessors: [new SimpleSpanProcessor({ exporter: new InMemorySpanExporter() })] }))
weFollow(true)
afterAll(() => [context, trace].forEach((each) => each.disable()))
// Bun does not apply the decorators of a parameter, which the build does.
for (const [at, token] of [DiscoveryService, ModulesContainer].entries()) Inject(token)(VigieModule, undefined, at)

/** Without a Vigie, nothing is read of a queue. */
const there = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => Response.json({}) })
afterAll(() => void there.stop(true))
type Any = Record<string, any>
let events: (Heard & Any)[] = []
let app: Awaited<ReturnType<typeof NestFactory.createApplicationContext>> | undefined
beforeEach(() => (events = []))
afterEach(() => app?.close())

/** What `@Decorator` before a method compiles to, the last one first. */
const decorate = (of: { prototype: object }, method: string, ...decorators: unknown[]) =>
  Object.defineProperty(of.prototype, method, (Reflect as Any).decorate(decorators, of.prototype, method, Object.getOwnPropertyDescriptor(of.prototype, method)))

async function start(providers: any[], options?: ScheduleModuleOptions) {
  class AppModule {}
  Module({ imports: [VigieModule.forRoot({ url: there.url.href, service: 'shop', pretty: false }), ScheduleModule.forRoot(options)], providers })(AppModule)
  listenTo((event) => void events.push(event))
  return (app = await NestFactory.createApplicationContext(AppModule, { logger: false }))
}
const ended = (kind: string) => events.filter(({ operation, action }) => operation === kind && !action)
const clocks = () => events.find(({ operation }) => operation === 'outbox.stands')?.stands
async function until(is: () => boolean) {
  for (const began = Date.now(); !is() && Date.now() - began < 5_000; ) await Bun.sleep(20)
}

class Reports {
  thisIs = 'mine'
  refresh() {
    if (this.thisIs !== 'mine') throw new Error('Not its own object')
  }
  warm() {
    return Promise.reject(new Error('No prices'))
  }
  nightly() {}
  named() {}
}
decorate(Reports, 'refresh', Interval(20))
decorate(Reports, 'warm', Timeout(10))
decorate(Reports, 'nightly', Cron('0 30 2 * * 1-5', { timeZone: 'Europe/Paris' }))
decorate(Reports, 'named', VigieJob('reports.named'), Interval(20))
class Monthly extends Reports {
  override nightly() {}
}
decorate(Monthly, 'nightly', Cron('0 4 1 * *', { timeZone: 'UTC' }))

test('each time a clock starts something is a run of its own, that fails when the method does', async () => {
  await start([Reports])
  await until(() => ended('Reports.refresh').length > 1 && ended('reports.named').length > 1)
  const [first, second] = ended('Reports.refresh')
  expect(first).toMatchObject({ outcome: 'succeeded', task: { kind: 'Reports.refresh', id: expect.any(String) }, traceId: expect.any(String) })
  expect(second!.task).not.toEqual(first!.task)
  expect(second!.traceId).not.toBe(first!.traceId)
  expect(ended('Reports.warm')).toMatchObject([{ outcome: 'failed', taskOutcome: { type: 'FAILED', reason: 'No prices' } }])
  // One with a name of its own is not said twice.
  expect(new Set(ended('reports.named').map(({ task }) => (task as Any).id)).size).toBe(ended('reports.named').length)
  expect(ended('Reports.named')).toEqual([])
})

test('Vigie is told when each should run, those of a class that extends another too', async () => {
  await start([Reports, Monthly])
  await until(() => clocks() !== undefined)
  expect(clocks()).toEqual({
    kinds: [], switches: [],
    clocks: [
      { kind: 'Reports.refresh', every: 20 }, { kind: 'Reports.nightly', cron: '30 2 * * 1-5', timezone: 'Europe/Paris' }, { kind: 'reports.named', every: 20 },
      { kind: 'Monthly.nightly', cron: '0 4 1 * *', timezone: 'UTC' }, { kind: 'Monthly.refresh', every: 20 }, { kind: 'reports.named', every: 20 },
    ],
  })
})

test('a method that a class has from another one is a run of its own class only', async () => {
  await start([Reports, Monthly])
  await until(() => ended('Reports.warm').length > 0 && ended('Monthly.warm').length > 0)
  expect([ended('Reports.warm').length, ended('Monthly.warm').length]).toEqual([1, 1])
})

test('an app that leaves them to another one says nothing of them', async () => {
  await start([Reports], { cronJobs: false, intervals: false, timeouts: false })
  await Bun.sleep(100)
  expect(events).toEqual([])
})

test('one that the app makes while it runs has the name that the app gave it, and those of @Cron are not said twice', async () => {
  class Ticks {
    each() {}
  }
  decorate(Ticks, 'each', Cron('* * * * * *', { name: 'each second' }))
  const registry = (await start([Ticks])).get(SchedulerRegistry)
  const [failing, late] = [async () => Promise.reject(new Error('No rates')), () => {}].map((onTick) => CronJob.from({ cronTime: '* * * * * *', onTick, errorHandler: () => {} }))
  registry.addCronJob('rates.sync', failing!)
  registry.addCronJob('late', late!)
  // Within a request, which is over long before.
  const request = trace.getTracer('app').startActiveSpan('POST /rates', (span) => (failing!.start(), span.end(), span.spanContext().traceId))
  await until(() => ended('rates.sync').length > 0 && ended('Ticks.each').length > 0)
  expect(ended('rates.sync')[0]).toMatchObject({ outcome: 'failed', taskOutcome: { reason: 'No rates' }, traceId: expect.any(String) })
  expect(ended('rates.sync')[0]!.traceId).not.toBe(request)
  expect(ended('each second')).toEqual([])
  expect(ended('late')).toEqual([])
})

test('a rule on seconds, a date, an offset: what Vigie cannot expect, it is not told', () => {
  const rule = (cronTime: unknown, more = {}) => clockOf('k', { cronTime, timeZone: 'UTC', ...more }).map(({ kind: _, ...clock }) => clock)
  expect(rule('*/5 * * * *')).toEqual([{ cron: '*/5 * * * *', timezone: 'UTC' }])
  expect(rule('15 */5 9-17 * * *')).toEqual([{ cron: '*/5 9-17 * * *', timezone: 'UTC' }])
  expect(rule('*/10 * * * * *')).toEqual([{ every: 10_000 }])
  for (const none of ['*/10 3 * * * *', '1,2 * * * * *', '@daily', new Date()]) expect(rule(none)).toEqual([])
  expect([...rule('0 * * * *', { disabled: true }), ...rule('0 * * * *', { utcOffset: 2 })]).toEqual([])
})
