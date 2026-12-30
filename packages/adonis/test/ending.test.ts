/** An Adonis app that is told to stop ends within two seconds of Vigie, whatever it still has to send: its events, its lines, its traces and its counts. */
import { afterAll, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { endingAlone } from '../../../test/fixtures/away.ts'
import { inOneFile } from './support/one-file.ts'

const app = join(import.meta.dir, 'fixtures/lines/main.ts')
const folder = mkdtempSync(join(tmpdir(), 'vigie-adonis-ending-'))
afterAll(() => rmSync(folder, { recursive: true, force: true }))
const how = { cwd: join(import.meta.dir, '..'), env: { STOPS: '1', HOST: '127.0.0.1', PORT: '0' } }

test.each([
  ['Node.js', async () => ['node', app]],
  ['Bun', async () => [process.execPath, app]],
  ['one compiled file', async () => [await inOneFile(app, folder)]],
  ['Node.js, with the `config/otel.ts` of 2.3', async () => ['node', join(import.meta.dir, 'fixtures/lines/of-2.3.ts')]],
])('under %s', async (_, command) => {
  const { refused, unheard } = await endingAlone(await command(), how)
  expect([refused.code, unheard.code]).toEqual([0, 0])
  expect(refused.ms).toBeLessThan(1_000)
  expect(unheard.ms).toBeLessThan(2_500)
}, 90_000)
