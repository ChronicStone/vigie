import { expect, test } from 'bun:test'
import { initLogger, type WideEvent } from 'evlog'
import { getActiveLogger, runWithEvent } from '../src/execution.ts'
import { followQueries } from '../src/queries.ts'

const events: WideEvent[] = []
const listen = () => initLogger({ silent: true, drain: ({ event }) => void events.push(event) })
const query = (text: string, attributes: object = { 'db.system.name': 'postgresql' }) => ({ attributes: { ...attributes, 'db.query.text': text }, duration: [0, 2_000_000] as [number, number], events: [] as { attributes?: object }[], status: {} as { message?: string } })

test('a request says its queries, how long they took and the one it repeats', async () => {
  listen()
  const follow = followQueries()
  await runWithEvent({ operation: 'orders.list' }, async () => {
    const all = [query('BEGIN'), query('select  *\n from orders'), query('select * from orders'), query('select * from people'), query('get x', { 'db.system': 'redis' })]
    for (const one of all) follow.onStart(one)
    // The driver answers outside of the request.
    await Promise.resolve()
    for (const one of all) follow.onEnd(one)
  })
  expect(events.at(-1)?.db).toEqual({ queries: 4, durationMs: 8, repeatedQueries: 2, repeatedStatement: 'select * from orders' })
})

test('one that no request asked for is counted for nobody, and its error says no value', () => {
  const follow = followQueries()
  const failed = { ...query('insert'), events: [{ attributes: { 'exception.message': 'Failed query: insert\nparams: Ada' } }], status: { message: 'Key (name)=(Ada) already exists.' } }
  follow.onStart(failed)
  follow.onEnd(failed)
  expect(JSON.stringify(failed)).not.toContain('Ada')
})

test('the event going on, or nothing', async () => {
  listen()
  expect(getActiveLogger()).toBeUndefined()
  await runWithEvent({ operation: 'report' }, (log) => expect(getActiveLogger()).toBe(log))
})
