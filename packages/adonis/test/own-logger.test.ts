import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { standIn } from '../../../test/fixtures/traces.ts'

const app = new URL('fixtures/evlog/main.js', import.meta.url).pathname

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

test.each([[{ evlog: '*' }, false], [{}, true]])('at a desk with %j among its packages, Vigie prints what it records of a request: %p', async (dependencies, isPrinted) => {
  const shop = mkdtempSync(join(tmpdir(), 'vigie-desk-'))
  writeFileSync(join(shop, 'package.json'), JSON.stringify({ name: 'shop', dependencies }))
  symlinkSync(new URL('../../../node_modules', import.meta.url).pathname, join(shop, 'node_modules'))
  const vigie = standIn()
  try {
    const ran = Bun.spawn(['node', app], { cwd: shop, env: { PATH: process.env.PATH, OWN: 'before', NODE_ENV: 'development', VIGIE_ENVIRONMENT: 'development', VIGIE_URL: vigie.url }, stdin: 'ignore', stdout: 'pipe', stderr: 'inherit' })
    const printed = await new Response(ran.stdout).text()
    // The last line is what the fixture gives to this test.
    expect(printed.trim().split('\n').slice(0, -1).join('\n').includes('orders.pay')).toBe(isPrinted)
    expect(vigie.lines.map(({ attributes }) => vigie.read(attributes)).filter(({ operation }) => operation === 'orders.pay')).toHaveLength(1)
  } finally {
    await vigie.stop()
    rmSync(shop, { recursive: true, force: true })
  }
}, 30_000)
