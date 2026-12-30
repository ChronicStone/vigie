import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MEASURED, standIn } from '../../../test/fixtures/traces.ts'
import { postgres, provider, redis } from './fixtures/shop/servers.js'
import { inOneFile } from './support/one-file.js'

const app = join(import.meta.dir, 'fixtures/shop/main.ts')
const folder = mkdtempSync(join(tmpdir(), 'vigie-started-'))
afterAll(() => rmSync(folder, { recursive: true, force: true }))

type Answer = [status: number, body: string, allowed: string | null]
/** What a visitor, a page and a CI ask of the shop. */
async function visit(at: string): Promise<Record<string, Answer>> {
  const ask = async (path: string, how: RequestInit = {}): Promise<Answer> => {
    const answer = await fetch(at + path, how)
    return [answer.status, await answer.text(), answer.headers.get('access-control-allow-origin')]
  }
  const page = { origin: 'https://shop.example', 'content-type': 'text/plain', 'x-forwarded-for': '203.0.113.9' }
  const ci = { authorization: 'Bearer vd_ci', 'content-type': 'application/json' }
  return {
    paid: await ask('/orders/7781/pay?page=2&to=ann@customer.example&code=pin-9911', { method: 'POST' }),
    health: await ask('/health'),
    reset: await ask('/reset/t0ken-of-ann'),
    nowhere: await ask('/nowhere'),
    asked: await ask('/vigie/v1/events', { method: 'OPTIONS', headers: page }),
    page: await ask('/vigie/v1/events?sent=1', { method: 'POST', headers: page, body: '[{"service":"shop-web","operation":"cart.opened"}]' }),
    mixed: await ask('/vigie/api/deployments', { method: 'POST', headers: { ...page, ...ci }, body: '{}' }),
    release: await ask('/vigie-releases/api/deployments', { method: 'POST', headers: ci, body: '{"version":"7f3a1c9"}' }),
  }
}

/** Runs it from start to end, and gives all that it said to Vigie. */
async function live(command: string[], ...args: string[]) {
  const [vigie, got] = [standIn(), [] as { url?: string; isTraced: boolean }[]]
  const [PG_PORT, REDIS_PORT, PROVIDER_PORT] = (await Promise.all([postgres(), redis(), provider(got)])).map(String)
  try {
    // Elsewhere, so that a compiled file finds nothing of this repository beside it.
    const running = Bun.spawn([...command, ...args], { cwd: folder, stderr: 'pipe', env: { ...process.env, NODE_ENV: 'production', HOST: '127.0.0.1', PORT: '0', PG_PORT, REDIS_PORT, PROVIDER_PORT, VIGIE_URL: vigie.url, VIGIE_KEY: 'vk_shop' } })
    const wrong = new Response(running.stderr).text()
    let out = ''
    let visited: Promise<Record<string, Answer>> | undefined
    for await (const part of running.stdout) {
      out += Buffer.from(part)
      const port = /^HERE (\d+)$/m.exec(out)?.[1]
      if (port) visited ??= visit(`http://127.0.0.1:${port}`).finally(() => running.kill('SIGTERM'))
    }
    const answers = (await visited) ?? {}
    if (await running.exited) throw new Error((await wrong) || out)
    return { answers, got, wrong: await wrong, metrics: vigie.metrics, spans: vigie.spans, lines: vigie.lines.map(({ attributes }) => vigie.read(attributes)), all: JSON.stringify([vigie.spans, vigie.lines]) + vigie.logs() }
  } finally {
    await vigie.stop()
  }
}

const ways: [string, () => Promise<string[]>][] = [
  ['Node.js', async () => ['node', app]],
  ['Bun', async () => [process.execPath, app]],
  ['one compiled file', async () => [await inOneFile(app, folder)]],
]
describe.each(ways)('an app that begins with `start`, under %s', (runtime, how) => {
  let command: string[]
  let heard: Awaited<ReturnType<typeof live>>
  beforeAll(async () => {
    command = await how()
    heard = await live(command)
  })
  const namesOf = (kind: number) => heard.spans.filter((span) => span.kind === kind).map(({ name }) => name)

  test('has each thing it did once, under its own name', () => {
    expect(heard.wrong).not.toContain('[vigie]')
    const statements = heard.spans.map(({ attributes }) => attributes['db.statement'] ?? attributes['db.query.text']).filter(Boolean)
    expect(statements).toEqual(['select * from orders where mail = $1', 'get session:*'])
    expect(namesOf(3).slice(2).sort()).toEqual(['books invoices.add', 'parcelo labels.create', 'pay-nest charges.read'])
    expect(namesOf(2)).toEqual(['POST /orders/:id/pay', 'GET /reset/:token', 'GET'])
    expect(namesOf(5)).toEqual(['task receipts.print'])
  })

  test('is measured: its memory, its loop, its answers, its calls and its queries', () => {
    // What Bun says of its loop is not true, and one compiled file is Bun.
    for (const each of ['process', 'heap', 'requests', 'calls', 'queries'] as const) expect([...heard.metrics.keys()], each).toEqual(expect.arrayContaining(MEASURED[each]))
    if (runtime === 'Node.js') expect(heard.metrics.has('nodejs.eventloop.utilization')).toBe(true)
    expect(heard.metrics.get('process.memory.usage')).toBeGreaterThan(10_000_000)
  })

  test('says what happened on the event of the request', () => {
    const line = heard.lines.find((each) => each['route.pattern'] === '/orders/:id/pay')!
    expect(line).toMatchObject({ status: '200', outcome: 'succeeded', 'parcelo.remote.requestCount': '1', 'parcelo.remote.lastStatus': '503', 'payNest.remote.lastOperation': 'charges.read', 'books.remote.requestCount': '1', 'emails.sent': '1', 'emails.template': 'ReceiptMail', 'db.queries': '1' })
    expect(heard.lines.find((each) => each['task.kind'] === 'receipts.print' && each.outcome)).toMatchObject({ outcome: 'skipped', 'taskOutcome.code': 'NO_PRINTER', 'task.key': 'order:7781' })
  })

  test('says nobody’s name, no secret, and no address of another company', () => {
    // None of them can be a part of an id or of a time.
    for (const gone of ['ann@', 'ann%40', 'Ann', 'door-4821', 'PL-8812', 't0ken', 'pin-9911', '8f2c11d0', 'shop@']) expect(heard.all.includes(gone), gone).toBe(false)
    expect(heard.got.map(({ isTraced }) => isTraced)).toEqual([true, false])
    expect(heard.all.includes('/health')).toBe(false)
  })

  test('passes on its pages and its releases, and neither is a request of the app', () => {
    const { paid, asked, page, mixed, release } = heard.answers
    expect([paid![0], asked, page, mixed![0], release![0]]).toEqual([200, [204, '', 'https://shop.example'], [200, '', 'https://shop.example'], 404, 200])
    expect(heard.all.includes('/vigie')).toBe(false)
  })

  test('and a command of it has one event', async () => {
    const [greeted, quiet] = await Promise.all([live(command, 'ace', 'people:greet'), live(command, 'ace', 'quiet')])
    expect(greeted.lines).toMatchObject([{ operation: 'command.run', 'command.name': 'people:greet', outcome: 'succeeded', greeted: '2' }])
    expect(quiet.lines).toEqual([])
  })
})
