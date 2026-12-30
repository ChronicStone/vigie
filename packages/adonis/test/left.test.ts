import { afterAll, beforeEach, expect, test } from 'bun:test'
import { createServer, get, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { PassThrough } from 'node:stream'
import { ExceptionHandler, type HttpContext } from '@adonisjs/core/http'
import { HttpContextFactory, RequestFactory, ResponseFactory } from '@adonisjs/core/factories/http'
import { type Heard, listenTo } from '../../../test/fixtures/heard.ts'
import { vigie } from '@vigiejs/sdk'
import { ambient } from '@vigiejs/sdk/runtime'
import { connectEvents } from '../src/logger.js'
import { useLogger } from '../src/execution.js'
import VigieMiddleware, { noteErrors } from '../src/middleware.js'

let kept: Heard[] = []
let work: () => Promise<unknown>
let asked: HttpContext | undefined
let answers: number | undefined
let ended = Promise.withResolvers<void>()
beforeEach(() => {
  kept = []
  ended = Promise.withResolvers()
  listenTo((event) => void kept.push(event))
})

/** Its event leaves at the end of the turn in which the request is over. Node's own server and response, as Adonis has them: only they know that the caller went away. */
const server = createServer((req: IncomingMessage, res: ServerResponse) => {
  const ctx = new HttpContextFactory().merge({ request: new RequestFactory().merge({ req, res }).create(), response: new ResponseFactory().merge({ req, res }).create() }).create()
  asked = ctx
  void new VigieMiddleware()
    .handle(ctx, async () => {
      if (answers) ctx.response.status(answers).send('no')
      await work()
    })
    .catch(() => ctx.response.status(500))
    .finally(() => {
      if (res.destroyed) setImmediate(ended.resolve)
      else res.once('finish', () => setImmediate(ended.resolve))
      ctx.response.finish()
    })
}).listen(0, '127.0.0.1')
afterAll(() => void server.close())
const url = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}/orders`

/** Asks, and does not wait for the answer. */
async function leave() {
  const asked = get(url()).on('error', () => {})
  await Bun.sleep(60)
  asked.destroy()
  await ended.promise
}

test('a caller who left before the answer is 499, and the time is what the app worked for nobody', async () => {
  work = () => Bun.sleep(400)
  await leave()
  expect(kept).toMatchObject([{ status: 499, outcome: 'aborted', reason: 'CLIENT_ABORTED' }])
  expect(kept[0]!.durationMs).toBeGreaterThan(300)
})

/** As `@adonisjs/transmit` gives them: it writes the head itself when Adonis sends the stream, after its middleware. */
class Events extends PassThrough {
  override pipe<T extends NodeJS.WritableStream>(to: T) {
    const response = to as unknown as ServerResponse
    response.writeHead(200, { 'content-type': 'text/event-stream' }).flushHeaders()
    response.write(':ok\n\n')
    return super.pipe(to)
  }
}

test('a screen that listens took the time it needed to open, and leaving it is no abandoned request', async () => {
  work = async () => {
    await Bun.sleep(30)
    asked!.response.stream(new Events())
  }
  const page = new AbortController()
  const answer = await fetch(url(), { headers: { accept: 'text/event-stream' }, signal: page.signal })
  await answer.body!.getReader().read()
  await Bun.sleep(400)
  expect(kept).toEqual([])
  page.abort()
  for (let i = 0; i < 100 && !kept.length; i++) await Bun.sleep(10)
  expect(kept).toMatchObject([{ status: 200, outcome: 'succeeded' }])
  expect(kept[0]!.durationMs).toBeWithin(25, 300)
})

test('so it is when the app stays with it until it is closed', async () => {
  work = async () => {
    const { response } = asked!.response
    await Bun.sleep(30)
    response.writeHead(200, { 'content-type': 'text/event-stream' }).write(':ok\n\n')
    await new Promise((closed) => response.once('close', closed))
  }
  const page = new AbortController()
  const answer = await fetch(url(), { headers: { accept: 'text/event-stream' }, signal: page.signal })
  await answer.body!.getReader().read()
  await Bun.sleep(400)
  page.abort()
  for (let i = 0; i < 100 && !kept.length; i++) await Bun.sleep(10)
  expect(kept).toMatchObject([{ status: 200, outcome: 'succeeded' }])
  expect(kept[0]!.durationMs).toBeWithin(25, 300)
})

test('a failure of the app stays one, whoever was still there', async () => {
  work = () => Bun.sleep(200).then(() => Promise.reject(new Error('No stock')))
  await leave()
  expect(kept).toMatchObject([{ status: 500, outcome: 'failed' }])
})

test('a caller who waited is answered as before, and a test hears the request with its level', async () => {
  using telemetry = vigie.test()
  // As in 2.3, whose logger was the one of evlog.
  work = async () => {
    useLogger().audit({ action: 'orders.read' })
    await useLogger().fork('orders.warm', () => useLogger().trace('Warm'))
    await Bun.sleep(20)
  }
  expect((await fetch(url())).status).toBeLessThan(300)
  await ended.promise
  expect(kept).toMatchObject([{ operation: 'orders.warm', requestId: expect.any(String) }, { outcome: 'succeeded', audit: { action: 'orders.read', outcome: 'success' } }])
  expect(kept[0]!.requestId).toBe(kept[1]!.requestId)
  ended = Promise.withResolvers()
  work = async () => (useLogger().warn('No stock left'), Promise.reject(new Error('No stock')))
  await fetch(url())
  await ended.promise
  expect(telemetry.requests).toMatchObject([{ method: 'GET', event: { level: 'info', outcome: 'succeeded' } }, { method: 'GET', status: 500, event: { level: 'error', error: { message: 'No stock' } } }])
  expect(telemetry.lines).toMatchObject([{ event: { operation: 'orders.warm' } }])
})

test('what happens in a request knows who asks before its end, also when the app has a sign-in of its own', async () => {
  let asker: string | undefined
  using _telemetry = vigie.test()
  using _back = { [Symbol.dispose]: () => void (VigieMiddleware.user = undefined) }
  // What it prints to find out is of this request too, and would ask again without end.
  VigieMiddleware.user = () => (console.log('Who asks'), 'u_7')
  connectEvents({ service: 'shop' } as never)
  work = async () => void (asker = ambient().user)
  await fetch(url())
  await ended.promise
  expect(asker).toBe('u_7')
  expect(kept).toMatchObject([{ user: { id: 'u_7' } }])
})

test('an answer of 500 is an error, also when nothing was thrown', async () => {
  using telemetry = vigie.test()
  answers = 500
  work = async () => void useLogger().warn('No printer')
  await fetch(url())
  await ended.promise
  answers = undefined
  expect(telemetry.requests).toMatchObject([{ status: 500, event: { level: 'error', outcome: 'failed', reason: 'HTTP_500' } }])
  expect(telemetry.requests[0]!.event).not.toHaveProperty('error')
})

/** What an app answers to someone may name somebody else. */
const refusal = (message: string, more: object) => Object.assign(new Error(message), more)

test('the sentence of a refusal stays between the app and its caller', async () => {
  work = () => Promise.reject(refusal('This number already belongs to Ada Lovelace.', { status: 409, code: 'E_NUMBER_TAKEN' }))
  await fetch(url())
  await ended.promise
  expect(kept).toMatchObject([{ status: 409, outcome: 'failed', reason: 'E_NUMBER_TAKEN' }])
  expect(JSON.stringify(kept)).not.toContain('Lovelace')
})

test('a form that was refused says which fields, and not what was in them', async () => {
  work = () => Promise.reject(refusal('Validation failure', { status: 422, code: 'E_VALIDATION_ERROR', messages: [{ field: 'email', rule: 'email', message: 'ada@example.com is not an address', value: 'ada@example.com' }] }))
  await fetch(url())
  await ended.promise
  expect(kept).toMatchObject([{ reason: 'E_VALIDATION_ERROR', error: { messages: ['email (email)'] } }])
  expect(JSON.stringify(kept)).not.toContain('ada@')
})

test('what a store says of its error beside its words is on the request that broke', async () => {
  work = () => Promise.reject(Object.assign(new Error('relation "nowhere" does not exist'), { code: '42P01', position: '15', routine: 'parserOpenTable', detail: 'Key (email)=(secret@shop.test) already exists.', sql: 'select secret', body: '{"card":"secret"}', client: { password: 'secret' } }))
  await fetch(url())
  await ended.promise
  expect(kept).toMatchObject([{ status: 500, error: { message: 'relation "nowhere" does not exist', code: '42P01', position: '15', routine: 'parserOpenTable' } }])
  expect(JSON.stringify(kept)).not.toContain('secret')
})

test('what the exception handler of the app adds to its line is on the request', async () => {
  noteErrors()
  class Handler extends ExceptionHandler {
    protected context(ctx: HttpContext) {
      return { ...super.context(ctx), tenant: 'paper-and-co', cart: { id: 'c_7' } }
    }
  }
  work = () => {
    const ctx = asked!
    return new Handler().report(new Error('No stock'), ctx).then(() => Promise.reject(new Error('No stock')))
  }
  await fetch(url())
  await ended.promise
  expect(kept).toMatchObject([{ status: 500, tenant: 'paper-and-co', cart: { id: 'c_7' }, error: { message: 'No stock' } }])
  expect(kept[0]).not.toHaveProperty('x-request-id')
})
