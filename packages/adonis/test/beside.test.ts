/** An app whose own `config/otel.ts` sends its traces to somebody else: they get what they had before Vigie followed the calls, and only Vigie reads its own words. */
import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { standIn } from '../../../test/fixtures/traces.ts'
import { provider } from './fixtures/shop/servers.js'

const app = join(import.meta.dir, 'fixtures/beside/main.js')
async function live(isBoth: boolean) {
  const [vigie, other, got] = [standIn(), standIn(), [] as { url?: string; isTraced: boolean }[]]
  try {
    const running = Bun.spawn(['node', app], { cwd: join(import.meta.dir, '..'), stderr: 'pipe', env: { PATH: process.env.PATH, NODE_ENV: 'production', VIGIE_URL: vigie.url, OTHER_URL: other.url, PROVIDER_PORT: String(await provider(got)), ...(isBoth && { IS_BOTH: '1' }) } })
    const wrong = await new Response(running.stderr).text()
    if (await running.exited) throw new Error(wrong)
    const callOf = ({ spans }: typeof vigie) => spans.filter(({ kind }) => kind === 3)
    return { ours: callOf(vigie), theirs: callOf(other), got, wrong }
  } finally {
    await Promise.all([vigie.stop(), other.stop()])
  }
}

test.each([['alone', false], ['beside Vigie', true]])('%s: the call has its trace, its name and its address, without a person', async (_, isBoth) => {
  const { ours, theirs, got, wrong } = await live(isBoth)
  expect(wrong).not.toContain('[vigie]')
  expect(got).toMatchObject([{ isTraced: true }])
  expect(theirs).toHaveLength(1)
  expect(theirs[0]!.name).toBe('POST')
  const { attributes } = theirs[0]!
  const address = attributes['url.full'] ?? attributes['http.url']
  expect(address).toContain('api.parcelo.example')
  expect(address).toEndWith('/labels/PL-8812?to=[REDACTED]&page=2')
  expect(Object.keys(attributes).filter((name) => /^(?:peer|provider|url\.template)/.test(name))).toEqual([])

  expect(ours).toHaveLength(isBoth ? 1 : 0)
  if (!isBoth) return
  expect(ours[0]).toMatchObject({ name: 'parcelo labels.create', attributes: { 'peer.service': 'parcelo', 'provider.operation': 'labels.create' } })
  expect(JSON.stringify(ours)).not.toContain('PL-8812')
})
