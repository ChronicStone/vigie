import { afterAll, beforeEach, expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import { request } from 'node:http'
import { connections, sendBeforeLeaving } from '../src/leaving.js'

/** Where evlog says that it listens too. Another test in the same run may have sent a line. */
const DRAINS = Symbol.for('evlog.drains.v2')
const held = globalThis as Record<symbol, unknown>
const before = held[DRAINS]
beforeEach(() => void (held[DRAINS] = { installed: false }))
afterAll(() => void (held[DRAINS] = before))

const app = () => {
  const signals: string[] = []
  return Object.assign(new EventEmitter(), { pid: 7, kill: (_: number, signal: string) => signals.push(signal), signals })
}

test('an app that nobody closes ends by the same signal, once the last traces are sent', async () => {
  const one = app()
  let sent = false
  sendBeforeLeaving(async () => void (sent = true), undefined, one)
  one.emit('SIGTERM')
  await Bun.sleep(5)
  expect({ sent, signals: one.signals }).toEqual({ sent: true, signals: ['SIGTERM'] })
})

test('an app that closes by itself is not cut short by a second signal', async () => {
  const one = app()
  let sent = false
  sendBeforeLeaving(async () => void (sent = true), undefined, one)
  one.once('SIGTERM', () => {})
  one.emit('SIGTERM')
  await Bun.sleep(5)
  expect({ sent, signals: one.signals }).toEqual({ sent: true, signals: [] })
})

test('the one who sends the lines listens too, and is not the app', async () => {
  held[DRAINS] = { installed: true }
  const [alone, closing] = [app(), app()]
  for (const one of [alone, closing]) {
    one.on('SIGTERM', () => {})
    sendBeforeLeaving(async () => {}, undefined, one)
  }
  closing.once('SIGTERM', () => {})
  for (const one of [alone, closing]) one.emit('SIGTERM')
  await Bun.sleep(5)
  expect({ alone: alone.signals, closing: closing.signals }).toEqual({ alone: ['SIGTERM'], closing: [] })
})

test('a request nobody waits for any more is cut, and none is opened after it', async () => {
  const deaf = Bun.serve({ port: 0, hostname: "127.0.0.1", idleTimeout: 0, fetch: () => new Promise<Response>(() => {}) })
  try {
    const { open, cut } = connections()
    const agent = await open('http:')
    const ask = () => new Promise<NodeJS.ErrnoException>((resolve) => request(deaf.url, { method: 'POST', agent }).on('error', resolve).end('spans'))
    const waiting = ask()
    await Bun.sleep(50)
    cut()
    const said = await Promise.all([waiting, ask()])
    expect(said.map(({ code, message }) => ({ code, message }))).toEqual(Array(2).fill({ code: undefined, message: 'Vigie did not answer, and the app is leaving.' }))
  } finally {
    void deaf.stop(true)
  }
})
