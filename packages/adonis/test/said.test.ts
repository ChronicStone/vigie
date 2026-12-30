/** A real Adonis app with an outbox: what the package only tells its logger, and what is left alone when there is no Vigie. */
import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { standIn } from '../../../test/fixtures/traces.ts'

const app = join(import.meta.dir, 'fixtures/outbox/main.js')
async function live(TELEMETRY: string, { isAlone = false, isWorking = true, delivers = 0 } = {}) {
  const vigie = standIn()
  try {
    const running = Bun.spawn(['node', app], { cwd: join(import.meta.dir, '..'), stderr: 'pipe', env: { PATH: process.env.PATH, NODE_ENV: 'production', TELEMETRY, ...(isWorking && { IS_WORKING: '1' }), ...(delivers && { DELIVERS: String(delivers) }), ...(!isAlone && { VIGIE_URL: vigie.url }) } })
    const [out, wrong] = await Promise.all([new Response(running.stdout).text(), new Response(running.stderr).text()])
    if (await running.exited) throw new Error(wrong)
    return { out, wrong, spans: vigie.spans, logged: vigie.events, lines: vigie.lines.map(({ severityText, attributes }) => ({ level: severityText, ...vigie.read(attributes) }) as Record<string, string>) }
  } finally {
    await vigie.stop()
  }
}
const HOOK = 'The onSettled hook failed.'

test.concurrent.each(['quiet', 'built', 'none'])('a hook that failed reaches Vigie, with a telemetry of the app that has no log and without one: %s', async (telemetry) => {
  const { lines, logged, wrong } = await live(telemetry)
  expect(wrong).toBe('')
  // One for each of the two jobs.
  const failed = [...lines, ...logged].filter((line) => line.message === HOOK)
  expect(failed).toHaveLength(2)
  expect(String(failed[0]!.level).toLowerCase()).toBe('error')
  expect(JSON.stringify(failed[0])).toContain('RangeError')
  expect(JSON.stringify(failed[0])).toContain('The board is away')
  // The rest of the telemetry of the app does what it did, and a run that failed is said by its run.
  const runs = lines.filter((line) => line['task.kind'] && line.outcome)
  expect(runs.map((line) => [line['task.kind'], line.outcome, line['task.causedBy']])).toEqual([['labels.print', 'failed', telemetry === 'none' ? undefined : 'app'], ['labels.count', 'succeeded', telemetry === 'none' ? undefined : 'app']])
  if (telemetry !== 'none') expect(lines.filter((line) => line.message?.includes('failed unexpectedly'))).toEqual([])
}, 30_000)

test.concurrent.each(['quiet', 'built'])('a delivery that fails is one problem: its run, which says why: %s', async (telemetry) => {
  const { lines, spans, wrong } = await live(telemetry, { delivers: 2 })
  expect(wrong).toBe('')
  const [run, ...more] = lines.filter((line) => line['task.kind'] === 'notice.deliver' && line.outcome)
  expect(more).toEqual([])
  expect(run).toMatchObject({ level: 'ERROR', outcome: 'failed', reason: 'DELIVERY_FAILED', 'taskOutcome.type': 'RETRY', 'error.name': 'RangeError', 'error.message': 'The mailbox is away', 'error.code': 'E_MAILBOX', 'error.stack': expect.stringContaining('app.js') })
  expect(spans.find(({ name }) => name === 'task notice.deliver')).toMatchObject({ status: { code: 2, message: 'The mailbox is away' } })
  // Of the second one, the run has no place left.
  const beside = lines.filter((line) => line !== run && line['error.message'])
  expect(beside).toMatchObject([{ message: 'A message of notice.deliver could not be delivered.', 'error.message': 'Mailbox 2 is away' }, { message: HOOK }])
}, 30_000)

test.concurrent('without a Vigie the outbox is never read, and a database without its tables is no news', async () => {
  const { out, wrong } = await live('quiet', { isAlone: true, isWorking: false })
  expect(out).toContain('reads: \n')
  expect(out + wrong).not.toContain('[vigie]')
  expect(out + wrong).not.toContain(HOOK)
}, 30_000)
