import { afterAll, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inOneFile } from './support/one-file.js'

const app = join(import.meta.dir, 'fixtures/followed.ts')
const folder = mkdtempSync(join(tmpdir(), 'vigie-followed-'))
afterAll(() => rmSync(folder, { recursive: true, force: true }))

const ways: [string, () => Promise<string[]>][] = [
  ['under Node', async () => ['node', await inOneFile(app, folder, { target: 'node', naming: 'app.mjs' })]],
  ['under Bun', async () => [process.execPath, app]],
  ['compiled', async () => [await inOneFile(app, folder)]],
]
test.each(ways)('%s, the e-mails and the commands of a real Adonis are followed, and nobody is named', async (_, how) => {
  // Elsewhere, so that a compiled file finds nothing of this repository beside it.
  const asked = Bun.spawn(await how(), { cwd: folder, stderr: 'pipe', env: { ...process.env, NODE_ENV: 'production' } })
  const [out, wrong] = await Promise.all([new Response(asked.stdout).text(), new Response(asked.stderr).text()])
  const line = out.split('\n').find((each) => each.startsWith('HEARD '))
  if (!line) throw new Error(wrong || out)
  expect(JSON.parse(line.slice(6))).toMatchObject([
    { operation: 'command.run', outcome: 'succeeded', command: { name: 'people:greet', args: '--token', exitCode: 0 }, emails: { sent: 1, failed: 1, template: 'WelcomeMail', error: 'EENVELOPE' } },
    { operation: 'command.run', outcome: 'failed', level: 'error', command: { name: 'breaks', exitCode: 1 }, error: { message: 'no such file' } },
  ])
  for (const gone of ['SECRET', 'Ada', 'customer.example', '4821', 'shop@']) expect(line).not.toContain(gone)
})
