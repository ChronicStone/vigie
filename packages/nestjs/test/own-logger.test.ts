import { expect, test } from 'bun:test'
import { standIn } from '../../../test/fixtures/traces.ts'

const app = new URL('fixtures/evlog.mjs', import.meta.url).pathname

test.each(['before', 'after'])('an app that starts its own evlog %s Vigie keeps its settings, and Vigie gets the event of its work', async (OWN) => {
  const vigie = standIn()
  const ran = Bun.spawn(['node', app], { env: { PATH: process.env.PATH, OWN, NODE_ENV: 'production', VIGIE_URL: vigie.url, VIGIE_SERVICE: 'shop-api', VIGIE_ENVIRONMENT: 'production' }, stdin: 'ignore', stdout: 'pipe', stderr: 'inherit' })
  const own = JSON.parse((await new Response(ran.stdout).text()).trim().split('\n').at(-1)!) as Record<string, unknown>[]
  await vigie.stop()
  expect(own.map(({ action, service, coupon, buyer }) => ({ action, service, coupon, buyer }))).toEqual([
    { action: 'stock.read', service: 'shop-own', coupon: '[REDACTED]', buyer: 'ada@shop.example' },
    { action: 'stock.kept', service: 'shop-own', coupon: '[REDACTED]', buyer: undefined },
  ])
  const sent = vigie.lines.map(({ attributes }) => vigie.read(attributes))
  expect(sent.filter(({ operation }) => operation === 'orders.pay')).toEqual([expect.objectContaining({ 'order.id': '7', buyer: 'a***@***.example' })])
}, 30_000)
