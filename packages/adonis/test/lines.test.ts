/** What an app writes with its own logger, `logger`, `ctx.logger` and a second one of its config, from a real Adonis app to what Vigie is sent. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { standIn } from '../../../test/fixtures/traces.ts'
import { inOneFile } from './support/one-file.ts'

const app = join(import.meta.dir, 'fixtures/lines/main.ts')
const folder = mkdtempSync(join(tmpdir(), 'vigie-adonis-lines-'))
afterAll(() => rmSync(folder, { recursive: true, force: true }))

async function live(command: string[], more: Record<string, string> = {}) {
  const vigie = standIn()
  try {
    const run = Bun.spawn(command, { cwd: join(import.meta.dir, '..'), env: { PATH: process.env.PATH, NODE_ENV: 'production', HOST: '127.0.0.1', PORT: '0', VIGIE_URL: vigie.url, VIGIE_KEY: 'vk_shop', ...more }, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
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
  ['Node.js', async () => ['node', app]],
  ['Bun', async () => [process.execPath, app]],
  ['one compiled file', async () => [await inOneFile(app, folder)]],
])('under %s', (_, how) => {
  let heard: Awaited<ReturnType<typeof live>>
  beforeAll(async () => void (heard = await live(await how())), 90_000)

  test('a line arrives once, with its level, its fields and the name of its logger, under its request', () => {
    expect(heard.says('paid by card')).toEqual([expect.objectContaining({ level: 'info', logger: 'shop', order: 7, service: 'shop-api', trace_id: heard.of('/pay')!.trace })])
    expect(heard.says('no receipt')).toEqual([expect.objectContaining({ level: 'warn', logger: 'mails', trace_id: expect.stringMatching(/^[0-9a-f]{32}$/) })])
    expect(heard.requests).toHaveLength(6)
  })

  test('so do those of a run, and those that no request asked for', () => {
    expect(heard.says('printing')).toEqual([expect.objectContaining({ logger: 'shop', trace_id: expect.any(String) })])
    const [open] = heard.says('open')
    expect(open).toMatchObject({ level: 'info', logger: 'shop' })
    expect(open).not.toHaveProperty('trace_id')
  })

  test('what the app does not print is not sent, nor a path that is left out', () => {
    expect(heard.printed).toContain('from the health check')
    expect(heard.all).not.toMatch(/hidden by|health check/)
  })

  test('what a logger of its config takes out is not sent either', () => {
    expect(heard.all).not.toContain('raw-')
    expect(heard.says('no receipt')[0]).toMatchObject({ order: 7, card: '[Redacted]', iban: '***', buyer: { name: '[Redacted]' } })
  })

  test('a refusal says none of its words, a failure all of them, and the framework writes neither a second time', () => {
    expect(heard.all).not.toContain('Lovelace')
    expect(heard.of('/broken')).toMatchObject({ 'error.message': 'No stock', 'error.stack': expect.stringContaining('No stock') })
    expect(heard.events.filter(({ message }) => /No stock|number/.test(String(message)))).toEqual([])
    expect(heard.printed).toContain('"msg":"No stock"')
  })

  test('nothing is added to what the app prints', () => {
    expect(heard.printed).toContain('"msg":"paid by card"')
    expect(heard.printed).not.toMatch(/trace_id|span_id/)
  })
})

test('an app of 2.3, whose own `config/otel.ts` sends the lines of its logger, has each of them once', async () => {
  const { printed, says, all, of } = await live(['node', join(import.meta.dir, 'fixtures/lines/of-2.3.ts')])
  expect(printed).toContain('paid by card')
  expect(of('/pay')).toBeDefined()
  for (const said of ['open', 'paid by card', 'no receipt', 'printing']) expect([said, all.split(`"${said}"`).length - 1]).toEqual([said, 1])
  // The one of a failure waits for the answer.
  expect(says('No stock')).toEqual([])
  expect(all).not.toContain('Lovelace')
}, 60_000)

test('`follow: { logs: false }`: the lines stay here, and the requests do not', async () => {
  const { printed, says, of } = await live(['node', app], { NO_LINES: '1' })
  expect(printed).toContain('paid by card')
  expect(says('paid by card')).toEqual([])
  expect(of('/pay')).toMatchObject({ status: '200' })
}, 60_000)
