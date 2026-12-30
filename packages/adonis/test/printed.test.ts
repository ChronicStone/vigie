import { expect, spyOn, test } from 'bun:test'
import { join } from 'node:path'
import { getActiveLogger, runWithEvent } from '../src/execution.js'
import { hearEvents, openOwn } from '@vigiejs/sdk/app'
import { initVigie } from '../src/logger.js'
import { runJob } from '../src/tasks.js'
import { capturing } from './support/captured.js'

const quiet = async (run: () => unknown) => {
  const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) => spyOn(console, method).mockImplementation(() => {}))
  await run()
  for (const each of spies) each.mockRestore()
}

/** A run that Vigie follows, the event that the app has for the same one, and a line between them. In a process of its own: it is written past the console. */
const TWICE = `
  import { openOwn } from '@vigiejs/sdk/app'
  import './src/execution.ts'
  import { initVigie } from './src/logger.ts'
  import { open } from './src/runs.ts'
  initVigie({ service: 'shop', environment: 'development', url: process.env.URL_OF_VIGIE, pretty: process.env.PRETTY === 'yes' })
  const ours = openOwn({ operation: 'receipts.send', task: { id: 't_1', kind: 'receipts.send' } })
  open.set('t_1', ours)
  openOwn({ operation: 'tasks.run', task: { id: 't_1', kind: 'receipts.send' }, receipt: { total: 12 }, link: 'https://shop.example/pay?token=SECRET' }).emit()
  open.delete('t_1')
  openOwn({ message: 'between' }).emit()
  ours.emit()
  process.exit(0)
`
test.each([['', 'no'], ['', 'yes'], ['http://127.0.0.1:1', 'yes']])('a run that the app has an event for is printed once, with what both say (Vigie: "%s", pretty: %s)', (url, pretty) => {
  const { stdout, stderr } = Bun.spawnSync([process.execPath, '-e', TWICE], { cwd: join(import.meta.dir, '..'), env: { ...process.env, NO_COLOR: '1', URL_OF_VIGIE: url, PRETTY: pretty } })
  const text = `${stdout}${stderr}`
  expect(text).toContain('between')
  expect(text.match(/operation/g)).toHaveLength(1)
  for (const gone of ['tasks.run', 'SECRET']) expect(text).not.toContain(gone)
  expect(text).toMatch(/total\W+12/)
})

test('a test hears whole events, as they are sent, and only while it listens', async () => {
  initVigie({ service: 'shop', environment: 'test', url: '', pretty: false } as never)
  const said = capturing(hearEvents)
  await quiet(async () => {
    await runJob({ kind: 'invoices.sync', id: 'i_1' }, ({ log }) => log.set({ invoice: { id: 7n, link: 'https://shop.example/pay?token=SECRET' } }))
    await runWithEvent({ operation: 'command.run', command: { name: 'prices:import' } }, () => {})
    await expect(runJob({ kind: 'invoices.sync', id: 'i_2' }, () => Promise.reject(new Error('no')))).rejects.toThrow('no')
    expect(getActiveLogger()).toBeUndefined()
  })
  expect(said.jobs).toMatchObject([{ outcome: 'succeeded', service: 'shop', invoice: { id: '7' }, message: 'invoices.sync succeeded' }, { outcome: 'failed', level: 'error', error: { message: 'no' } }])
  expect(said.commands).toHaveLength(1)
  expect(said.requests).toEqual([])
  // Two said that they began.
  expect(said.all).toHaveLength(5)
  expect(JSON.stringify(said.all)).not.toContain('SECRET')
  said.clear()
  said.stop()
  await quiet(() => openOwn({ message: 'later' }).emit())
  expect(said.all).toEqual([])
})
