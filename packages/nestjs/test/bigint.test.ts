/** Prisma, Drizzle and pg give bigint ids. JSON has none, and one of them must cost neither the work nor the event. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { resolveConfig } from '../src/config.js'
import { runWithEvent, useLogger } from '../src/execution.js'
import { flushVigie, initVigie } from '../src/logger.js'
import { runJob } from '../src/tasks.js'

const got: string[] = []
const vigie = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: async (request) => (got.push(await request.text()), Response.json({})) })
beforeAll(() => initVigie(resolveConfig({ url: vigie.url.href, service: 'shop', environment: 'production' })))
afterAll(() => {
  initVigie(resolveConfig({ url: '', service: 'app', environment: 'test' }))
  void vigie.stop(true)
})

test('the work ends as it should, the event is sent, and nothing is printed twice', async () => {
  const printed: unknown[] = []
  const { log, info } = console
  console.log = console.info = (...words: unknown[]) => void printed.push(...words)
  try {
    expect(await runWithEvent({ operation: 'orders.pay' }, () => (useLogger().set({ order: { id: 5n } }), 'paid'))).toBe('paid')
    expect(await runJob({ kind: 'emails.send', id: 'e_1' }, ({ log: event }) => (event.set({ lines: [{ id: 6n }] }), 'sent'))).toBe('sent')
    await flushVigie()
  } finally {
    Object.assign(console, { log, info })
  }
  expect(got.join()).toContain('orders.pay')
  expect(got.join()).toContain('emails.send')
  expect(got.join()).toMatch(/"order\.id","value":\{"stringValue":"5"\}/)
  expect(printed).toEqual([])
})
