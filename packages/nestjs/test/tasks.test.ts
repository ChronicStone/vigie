import { expect, test } from 'bun:test'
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
}
for (const name of ['syncJob', 'asyncJob', 'quietJob', 'brokenJob']) {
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

test('the method keeps its name for Nest metadata', () => {
  expect(jobs.syncJob.name).toBe('syncJob')
})
