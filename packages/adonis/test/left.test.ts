import { afterAll, beforeEach, expect, test } from 'bun:test'
import { createServer, get, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { HttpContextFactory, RequestFactory, ResponseFactory } from '@adonisjs/core/factories/http'
import { initLogger, type WideEvent } from 'evlog'
import VigieMiddleware from '../src/middleware.js'

let kept: WideEvent[] = []
let work: () => Promise<unknown>
let ended = Promise.withResolvers<void>()
beforeEach(() => {
  kept = []
  ended = Promise.withResolvers()
  initLogger({ env: { service: 'shop' }, silent: true, drain: ({ event }) => void kept.push(event) })
})

/** Node's own server and response, as Adonis has them: only they know that the caller went away. */
const server = createServer((req: IncomingMessage, res: ServerResponse) => {
  const ctx = new HttpContextFactory().merge({ request: new RequestFactory().merge({ req, res }).create(), response: new ResponseFactory().merge({ req, res }).create() }).create()
  void new VigieMiddleware()
    .handle(ctx, work)
    .catch(() => ctx.response.status(500))
    .finally(() => (ctx.response.finish(), ended.resolve()))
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

test('a failure of the app stays one, whoever was still there', async () => {
  work = () => Bun.sleep(200).then(() => Promise.reject(new Error('No stock')))
  await leave()
  expect(kept).toMatchObject([{ status: 500, outcome: 'failed' }])
})

test('a caller who waited is answered as before', async () => {
  work = () => Bun.sleep(20)
  expect((await fetch(url())).status).toBeLessThan(300)
  expect(kept[0]).toMatchObject({ outcome: 'succeeded' })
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
