import { afterAll, beforeAll, expect, test } from 'bun:test'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { HttpContextFactory, RequestFactory, ResponseFactory } from '@adonisjs/core/factories/http'
import { context, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api'
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks'
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-proto'
import { BatchSpanProcessor, TracerProvider } from '@opentelemetry/sdk-trace'
import { standIn } from '../../../test/fixtures/traces.ts'
import { flushVigie, initVigie } from '../src/logger.js'
import VigieMiddleware from '../src/middleware.js'
import { followQueries } from '../src/queries.js'

const vigie = standIn()
// The tests of the other packages run in this process, and the first provider given is kept.
for (const each of [context, trace]) each.disable()
context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable())
// As @adonisjs/otel makes it of config/otel.ts: ours first, then a batch for each destination.
const provider = new TracerProvider({ spanProcessors: [followQueries(), new BatchSpanProcessor({ exporter: new OTLPTraceExporter({ url: `${vigie.url}/otlp/v1/traces` }), scheduledDelayMillis: 60_000 })] })
trace.setGlobalTracerProvider(provider)
const tracer = trace.getTracer('shop')
beforeAll(() => initVigie({ url: vigie.url, service: 'shop', environment: 'production', pretty: false }))

let work: () => Promise<unknown>
/** What the instrumentation of HTTP does around a request, and what @adonisjs/otel does with every error that the exception handler gets. */
const server = createServer((req: IncomingMessage, res: ServerResponse) => {
  const ctx = new HttpContextFactory().merge({ request: new RequestFactory().merge({ req, res }).create(), response: new ResponseFactory().merge({ req, res }).create() }).create()
  const span = tracer.startSpan(req.url!, { kind: SpanKind.SERVER })
  void context.with(trace.setSpan(context.active(), span), async () => {
    await new VigieMiddleware().handle(ctx, work).catch((error: Error & { status?: number }) => {
      const active = trace.getActiveSpan()!
      active.recordException(error)
      active.setStatus({ code: SpanStatusCode.ERROR, message: error.message })
      ctx.response.status(error.status ?? 500)
    })
    span.setAttribute('http.response.status_code', ctx.response.getStatus())
    span.end()
    ctx.response.finish()
  })
}).listen(0, '127.0.0.1')
afterAll(async () => {
  server.close()
  await provider.shutdown()
  await flushVigie()
  await vigie.stop()
  for (const each of [context, trace]) each.disable()
})

/** A span that the app opens itself, which its error crosses. */
const step = <T>(name: string, run: () => Promise<T>): Promise<T> =>
  tracer.startActiveSpan(name, async (span) => {
    try {
      return await run()
    } catch (error) {
      span.recordException(error as Error)
      span.setStatus({ code: SpanStatusCode.ERROR, message: (error as Error).message })
      throw error
    } finally {
      span.end()
    }
  })

/** Asks, and gives what Vigie got of it: the request, and the steps in it. */
async function ask(path: string, does: () => Promise<unknown>) {
  work = does
  vigie.spans.length = 0
  await (await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`)).text()
  await provider.forceFlush()
  return { request: vigie.spans.find(({ name }) => name === path)!, steps: vigie.spans.filter(({ name }) => name !== path), all: JSON.stringify(vigie.spans) }
}
const thrown = (message: string, more: object = {}) => Object.assign(new Error(message), more)
const taken = () => thrown('This number already belongs to Ada Lovelace.', { status: 409, code: 'E_NUMBER_TAKEN' })

test('a refusal says its kind and its status in the trace, and none of its words', async () => {
  const { request, all } = await ask('/taken', () => Promise.reject(taken()))
  expect(request).toMatchObject({ attributes: { 'http.response.status_code': '409' }, errors: [{ 'exception.type': 'E_NUMBER_TAKEN' }], status: { code: 2 } })
  expect(all).not.toContain('Lovelace')
  expect(all).not.toContain('traces.test')
})

test('nor does a step that it crossed', async () => {
  const { steps, all } = await ask('/taken/in-a-step', () => step('reserve', () => Promise.reject(taken())))
  expect(steps).toMatchObject([{ name: 'reserve', errors: [{ 'exception.type': 'E_NUMBER_TAKEN' }], status: { code: 2 } }])
  expect(all).not.toContain('Lovelace')
})

test('nor the error of a library that the app made a refusal of', async () => {
  const { steps, all } = await ask('/taken/by-the-database', () => step('insert', () => Promise.reject(thrown('Lovelace has this number'))).catch(() => Promise.reject(taken())))
  expect(steps).toMatchObject([{ errors: [{ 'exception.type': 'Error' }] }])
  expect(all).not.toContain('Lovelace')
})

test('nor a step that ends after the answer', async () => {
  const late = Promise.withResolvers<void>()
  let over: Promise<unknown> | undefined
  await ask('/taken/late', () => {
    over = step('mail', () => late.promise.then(() => Promise.reject(thrown('Lovelace was not told')))).catch(() => {})
    return Promise.reject(taken())
  })
  late.resolve()
  await over
  await provider.forceFlush()
  expect(vigie.spans.map(({ name }) => name)).toContain('mail')
  expect(JSON.stringify(vigie.spans)).not.toContain('Lovelace')
})

test('a failure keeps its message and its stack, masked as in the event', async () => {
  const { request, steps } = await ask('/broken', () => step('pay', () => Promise.reject(thrown('No stock for ada@example.com, asked with Bearer abcdefghijklmnop0123456789'))))
  await flushVigie()
  for (const { errors, status } of [request, ...steps]) {
    const said = errors[0]!['exception.message']!
    expect(said).toStartWith('No stock for ')
    expect(status.message).toBe(said)
    expect(vigie.logs()).toContain(said)
    expect(errors[0]!['exception.stacktrace']).toContain('traces.test')
  }
  expect(steps).toHaveLength(1)
  for (const secret of ['ada@example.com', 'abcdefghijklmnop0123456789']) expect(JSON.stringify(vigie.spans) + vigie.logs()).not.toContain(secret)
})

test('a refusal that the app got over stays unsaid, whatever the answer', async () => {
  const { request, steps, all } = await ask('/broken/after-a-refusal', async () => {
    await step('reserve', () => Promise.reject(taken())).catch(() => {})
    throw thrown('No stock')
  })
  expect(request.errors).toMatchObject([{ 'exception.message': 'No stock' }])
  expect(steps).toMatchObject([{ errors: [{ 'exception.type': 'E_NUMBER_TAKEN' }] }])
  expect(all).not.toContain('Lovelace')
})

test('an error that the app got over, and that is no refusal, says why', async () => {
  const { steps } = await ask('/fine', () => step('cache', () => Promise.reject(thrown('connect ECONNREFUSED'))).catch(() => {}))
  expect(steps).toMatchObject([{ errors: [{ 'exception.message': 'connect ECONNREFUSED' }], status: { message: 'connect ECONNREFUSED' } }])
})

test('a job answers nobody: its error is said in full, and masked', async () => {
  vigie.spans.length = 0
  await tracer.startActiveSpan('task invoices.send', { kind: SpanKind.CONSUMER, root: true }, async (span) => {
    await step('upload', () => Promise.reject(thrown('409 from the provider for ada@example.com', { status: 409 }))).catch((error: Error) => span.setStatus({ code: SpanStatusCode.ERROR, message: error.message }))
    span.end()
  })
  await provider.forceFlush()
  const [upload, job] = [vigie.spans.find(({ name }) => name === 'upload')!, vigie.spans.find(({ name }) => name === 'task invoices.send')!]
  expect(upload.errors[0]!['exception.message']).toStartWith('409 from the provider for ')
  expect(upload.errors[0]!['exception.stacktrace']).toContain('traces.test')
  expect(job.status.message).toBe(upload.errors[0]!['exception.message']!)
  expect(JSON.stringify(vigie.spans)).not.toContain('ada@example.com')
})
