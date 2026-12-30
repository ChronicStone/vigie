import { afterAll, beforeEach, expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import { sendBeforeLeaving } from '@vigiejs/sdk/app'

/** Where evlog says that it listens too. Another test in the same run may have sent a line. */
const DRAINS = Symbol.for('evlog.drains.v2')
const held = globalThis as Record<symbol, unknown>
const before = held[DRAINS]
beforeEach(() => void (held[DRAINS] = { installed: false }))
afterAll(() => void (held[DRAINS] = before))

const app = () => {
  const signals: string[] = []
  return Object.assign(new EventEmitter(), { pid: 7, kill: (_: number, signal: string) => signals.push(signal), exit: (code?: number) => signals.push(code === undefined ? 'exit' : `exit ${code}`), signals })
}
const sending = () => {
  const said: string[] = []
  const says = (what: string) => async () => void (said.at(-1) === what || said.push(what))
  return { said, flush: says('sent'), shutdown: says('over') }
}

test('an app that nobody closes ends by the same signal, once the last traces are sent', async () => {
  const [one, traces] = [app(), sending()]
  sendBeforeLeaving(traces, one as never)
  one.emit('SIGTERM')
  await Bun.sleep(5)
  expect({ said: traces.said, signals: one.signals }).toEqual({ said: ['over'], signals: ['SIGTERM'] })
})

test('an app that closes by itself goes on being followed until it has, and no second signal cuts it short', async () => {
  const [one, traces] = [app(), sending()]
  sendBeforeLeaving(traces, one as never)
  one.once('SIGTERM', () => {})
  one.emit('SIGTERM')
  await Bun.sleep(5)
  expect({ said: traces.said, signals: one.signals }).toEqual({ said: ['sent'], signals: [] })
  one.emit('beforeExit')
  await Bun.sleep(5)
  expect({ said: traces.said, signals: one.signals }).toEqual({ said: ['sent', 'over'], signals: [] })
})

test('Nest closes, and then sends the signal to itself: the job it ended meanwhile is sent before it goes', async () => {
  const [one, traces] = [app(), sending()]
  sendBeforeLeaving(traces, one as never)
  one.once('SIGTERM', () => {})
  one.emit('SIGTERM')
  await Bun.sleep(5)
  one.emit('SIGTERM')
  await Bun.sleep(5)
  expect({ said: traces.said, signals: one.signals, listens: one.listenerCount('SIGTERM') }).toEqual({ said: ['sent', 'over'], signals: ['SIGTERM'], listens: 0 })
})

test('the one who sends the lines listens too, and is not the app', async () => {
  held[DRAINS] = { installed: true }
  const [alone, closing] = [app(), app()]
  for (const one of [alone, closing]) {
    one.on('SIGTERM', () => {})
    sendBeforeLeaving(sending(), one as never)
  }
  closing.once('SIGTERM', () => {})
  for (const one of [alone, closing]) one.emit('SIGTERM')
  await Bun.sleep(5)
  expect({ alone: alone.signals, closing: closing.signals }).toEqual({ alone: ['SIGTERM'], closing: [] })
})
