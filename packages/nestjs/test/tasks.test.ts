import { expect, test } from 'bun:test'
import { type Heard, listenTo } from '../../../test/fixtures/heard.ts'
import { useLogger } from '../src/execution.ts'
import { VigieJob, skipRun } from '../src/tasks.ts'

class Jobs {
  syncJob() {
    return 42
  }
  async asyncJob() {
    return 'done'
  }
  quietJob() {
    skipRun('NOTHING_TO_DO')
    return 'skipped'
  }
  brokenJob() {
    throw new Error('boom')
  }
  refusedJob() {
    useLogger().set({ outcome: 'denied', reason: 'ACCOUNT_MISMATCH' })
    throw new Error('Another account')
  }
}
for (const name of ['syncJob', 'asyncJob', 'quietJob', 'brokenJob', 'refusedJob']) {
  const d = Object.getOwnPropertyDescriptor(Jobs.prototype, name)
  Object.defineProperty(Jobs.prototype, name, VigieJob(`jobs.${name}`)(Jobs.prototype, name, d))
}
const jobs = new Jobs()

test('a sync task method stays sync', () => {
  expect(jobs.syncJob()).toBe(42)
  expect(jobs.quietJob()).toBe('skipped')
})

test('an async task method still resolves', async () => {
  const result = jobs.asyncJob()
  expect(result).toBeInstanceOf(Promise)
  expect(await result).toBe('done')
})

test('a throwing task method still throws', () => {
  expect(() => jobs.brokenJob()).toThrow(/boom/)
})

test('a job that says it was refused stays refused, and still throws', () => {
  const events: Heard[] = []
  listenTo((event) => void events.push(event))
  expect(() => jobs.refusedJob()).toThrow('Another account')
  expect(events.at(-1)).toMatchObject({ level: 'warn', outcome: 'denied', reason: 'ACCOUNT_MISMATCH', taskOutcome: { type: 'FAILED', code: 'ACCOUNT_MISMATCH' } })
  expect(events.at(-1)!.error).toBeUndefined()
})

test('the method keeps its name for Nest metadata', () => {
  expect(jobs.syncJob.name).toBe('syncJob')
})

test('an error that a method handled stays handled, and one that nobody waits for is still an unhandled one', async () => {
  const ran = Bun.spawn(['node', new URL('fixtures/handled.mjs', import.meta.url).pathname], { env: { PATH: process.env.PATH }, stdin: 'ignore', stdout: 'pipe', stderr: 'inherit' })
  expect(JSON.parse((await new Response(ran.stdout).text()).trim().split('\n').at(-1)!)).toEqual({ forgotten: 1, handled: 0 })
})
