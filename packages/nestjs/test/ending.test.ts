/** A Nest app that is told to stop ends within two seconds of Vigie, whatever it still has to send: its events, its lines, its traces and its counts. */
import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { endingAlone } from '../../../test/fixtures/away.ts'

const app = join(import.meta.dir, 'fixtures/lines.mjs')
test.each([['Node.js', 'node'], ['Bun', process.execPath]])('under %s', async (_, run) => {
  const { refused, unheard } = await endingAlone([run, app, 'nest'], { cwd: join(import.meta.dir, '..'), env: { STOPS: '1' } })
  // By the signal, or because nothing is left to do.
  for (const { signal, code } of [refused, unheard]) expect([signal, code]).toEqual(signal ? ['SIGTERM', null] : [null, 0])
  expect(refused.ms).toBeLessThan(1_000)
  expect(unheard.ms).toBeLessThan(2_500)
}, 60_000)
