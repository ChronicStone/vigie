/** What an app writes with `new Logger('Orders')`, printed by Nest or by nestjs-pino, from a real app to what Vigie is sent. */
import { beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { standIn } from '../../../test/fixtures/traces.ts'

const app = join(import.meta.dir, 'fixtures/lines.mjs')
async function live(command: string[], more: Record<string, string> = {}) {
  const vigie = standIn()
  try {
    const run = Bun.spawn(command, { cwd: join(import.meta.dir, '..'), env: { PATH: process.env.PATH, NODE_ENV: 'production', VIGIE_SERVICE: 'shop-api', VIGIE_URL: vigie.url, VIGIE_KEY: 'vk_shop', ...more }, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
    const [printed, wrong] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text()])
    if (await run.exited) throw new Error(wrong || printed)
    const events = vigie.events as Record<string, any>[]
    /** What the module says of each request and of each run goes its own way. */
    const requests = vigie.lines.map(({ traceId, attributes }) => ({ ...(vigie.read(attributes) as Record<string, string>), trace: traceId }) as Record<string, unknown>)
    return { printed, events, requests, all: JSON.stringify([events, vigie.lines]), says: (message: string) => events.filter((line) => line.message === message), of: (path: string) => requests.find((request) => request.path === path) }
  } finally {
    await vigie.stop()
  }
}

describe.each([
  ['the logger of Nest, under Node.js', ['node', app, 'nest'], true],
  ['nestjs-pino, under Node.js', ['node', app, 'pino'], true],
  // Nothing follows a server of node:http there: a line is under the event of its request.
  ['the logger of Nest, under Bun', [process.execPath, app, 'nest'], false],
  ['nestjs-pino, under Bun', [process.execPath, app, 'pino'], false],
])('%s', (_, command, hasTraces) => {
  let heard: Awaited<ReturnType<typeof live>>
  beforeAll(async () => void (heard = await live(command)), 60_000)

  test('a line arrives once, with its level, its fields and its class', () => {
    expect(heard.says('paid')).toEqual([expect.objectContaining({ level: 'info', logger: 'Orders', order: 7, service: 'shop-api' })])
    expect(heard.says('printing')).toEqual([expect.objectContaining({ level: 'info', logger: 'Receipts' })])
    expect(heard.requests).toHaveLength(4)
  })

  test.if(hasTraces)('it is under its request, and one that no request asked for is alone', () => {
    expect(heard.says('paid')[0]!.trace_id).toBe(heard.of('/pay')!.trace)
    expect(heard.says('paid')[0]!.trace_id).toMatch(/^[0-9a-f]{32}$/)
    expect(heard.says('open')).toEqual([expect.objectContaining({ logger: 'Start' })])
    expect(heard.says('open')[0]).not.toHaveProperty('trace_id')
  })

  test('what the app does not print is not sent, nor a path that is left out', () => {
    expect(heard.printed).toContain('from the health check')
    expect(heard.all).not.toMatch(/hidden by|health check/)
  })

  test('a refusal says none of its words, and no request is said twice', () => {
    const { all } = heard
    expect(all).not.toContain('Lovelace')
    expect(all).not.toContain('8f2c11d0')
    expect(heard.says('request completed')).toEqual([])
    expect(heard.says('No stock').length).toBeGreaterThan(0)
  })
})

test.each([['Node.js', 'node'], ['Bun', process.execPath]])('what a logger of the app takes out does not leave it, under %s', async (_, run) => {
  const { all, events } = await live([run, app, 'nest'])
  expect(all).not.toContain('raw-')
  for (const logger of ['InText', 'InObject', 'InJson', 'Before', 'Redact']) expect(events.find((line) => line.logger === logger)).toMatchObject({ message: expect.stringContaining('sold'), order: 7 })
}, 60_000)

test('`follow: { logs: false }`: the lines stay here, and the requests do not', async () => {
  const { printed, says, of } = await live(['node', app, 'nest'], { NO_LINES: '1' })
  expect(printed).toContain('paid')
  expect(says('paid')).toEqual([])
  expect(of('/pay')).toMatchObject({ status: '200' })
}, 60_000)

test.each([['Node.js', 'node'], ['Bun', process.execPath]])('a command prints its result, which is no line of the app: what its logger writes is one, under %s', async (_, run) => {
  const command = app.replace('lines.mjs', 'command.mjs')
  const [heard, asked] = await Promise.all([live([run, command]), live([run, command], { ALL: '1' })])
  expect(heard.printed).toContain('ann@shop.example')
  expect(heard.all).not.toContain('shop.example')
  expect(heard.says('exported')).toEqual([expect.objectContaining({ level: 'info', order: 7 })])
  // The app may want both.
  expect(asked.all).toContain('email;order')
}, 60_000)
