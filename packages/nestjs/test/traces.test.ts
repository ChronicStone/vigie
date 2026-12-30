import { afterAll, beforeAll, expect, test } from 'bun:test'
import { join } from 'node:path'
import { standIn } from '../../../test/fixtures/traces.ts'

const vigie = standIn()
let app: Bun.Subprocess<'ignore', 'pipe', 'inherit'>
let port: string
/** On Node.js, whose modules OpenTelemetry follows. */
beforeAll(async () => {
  app = Bun.spawn(['node', join(import.meta.dir, 'fixtures/shop.mjs')], { cwd: join(import.meta.dir, '..'), env: { PATH: process.env.PATH, VIGIE_URL: vigie.url, NODE_ENV: 'production', OTEL_BSP_SCHEDULE_DELAY: '300' }, stdin: 'ignore', stdout: 'pipe', stderr: 'inherit' })
  let said = ''
  for await (const chunk of app.stdout) {
    said += new TextDecoder().decode(chunk)
    port = /port (\d+)/.exec(said)?.[1] ?? ''
    if (port) break
  }
})
afterAll(async () => {
  app.kill('SIGKILL')
  await vigie.stop()
})

const SERVER = 2
/** Asks, and gives all that Vigie got of it, once the request itself came. */
async function ask(path: string) {
  const { status } = await fetch(`http://127.0.0.1:${port}${path}`)
  const [request] = await vigie.until(({ kind, attributes }) => kind === SERVER && attributes['http.route'] === path)
  return { status, request: request! }
}
const failed = () => vigie.spans.filter(({ errors, status }) => errors.length || status.message)
const all = () => JSON.stringify(vigie.spans)

test('a job answers nobody: its error is said in full, and masked', async () => {
  const [job] = await vigie.until(({ name }) => name === 'task invoices.send')
  const [send] = await vigie.until(({ name }) => name === 'send')
  const [upload] = await vigie.until(({ name }) => name === 'upload')
  expect(send!.errors[0]!['exception.message']).toStartWith('The provider refused ')
  expect(send!.errors[0]!['exception.stacktrace']).toContain('shop.mjs')
  expect(job!.status.message).toBe(send!.errors[0]!['exception.message']!)
  expect(upload!.errors[0]!['exception.message']).toBe('This number already belongs to Ada Lovelace.')
  expect(all()).not.toContain('ada@example.com')
})

test('a refusal says its kind and its status in the trace, and none of its words', async () => {
  vigie.spans.length = 0
  const { status, request } = await ask('/taken')
  expect({ status, said: request.attributes['http.response.status_code'] ?? request.attributes['http.status_code'] }).toEqual({ status: 409, said: '409' })
  expect(vigie.spans.find(({ name }) => name === 'reserve')).toMatchObject({ errors: [{ 'exception.type': 'ConflictException' }], status: { code: 2 } })
  expect(all()).not.toContain('Lovelace')
  expect(all()).not.toContain('exception.stacktrace')
})

test('nor does the error of a library that the app made a refusal of', async () => {
  vigie.spans.length = 0
  await ask('/taken/by-the-database')
  expect(vigie.spans.find(({ name }) => name === 'insert')).toMatchObject({ errors: [{ 'exception.type': 'Error' }] })
  expect(all()).not.toContain('Lovelace')
})

test('a failure keeps its message and its stack, masked as in the event', async () => {
  vigie.spans.length = 0
  expect((await ask('/broken')).status).toBe(500)
  expect(failed().map(({ name }) => name)).toContain('pay')
  for (let i = 0; i < 100 && !vigie.logs().includes('No stock for '); i++) await Bun.sleep(25)
  for (const { errors, status } of failed()) {
    const said = errors[0]!['exception.message']!
    expect(said).toStartWith('No stock for ')
    expect(status.message).toBe(said)
    expect(vigie.logs()).toContain(said)
    expect(errors[0]!['exception.stacktrace']).toContain('shop.mjs')
  }
  for (const secret of ['ada@example.com', 'abcdefghijklmnop0123456789']) expect(all() + vigie.logs()).not.toContain(secret)
})

test('a refusal that the app got over stays unsaid, whatever the answer', async () => {
  vigie.spans.length = 0
  await ask('/broken/after-a-refusal')
  expect(vigie.spans.find(({ name }) => name === 'reserve again')).toMatchObject({ errors: [{ 'exception.type': 'ConflictException' }] })
  expect(vigie.spans.find(({ name }) => name === 'pay')).toMatchObject({ errors: [{ 'exception.message': 'No stock' }], status: { message: 'No stock' } })
  expect(all()).not.toContain('Lovelace')
})
