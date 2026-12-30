import 'reflect-metadata'
import { expect, test } from 'bun:test'
import { Controller, Get, HttpCode, Inject, Module } from '@nestjs/common'
import { DiscoveryService, ModulesContainer, NestFactory } from '@nestjs/core'
import { vigie } from '@vigiejs/sdk'
import { VigieModule } from '../index.ts'
import { runWithEvent, useLogger } from '../src/execution.ts'

// Bun does not apply the decorators of a parameter, which the build does.
for (const [at, token] of [DiscoveryService, ModulesContainer].entries()) Inject(token)(VigieModule, undefined, at)

class Orders {
  list() {
    useLogger().warn('Read from the copy')
    // As in 2.3, whose logger was the one of evlog.
    useLogger().audit({ action: 'orders.read', actor: { type: 'user', id: 'u_1' } })
    void useLogger().fork('orders.warm', () => useLogger().trace('Warm'))
    return []
  }
  pay() {
    throw new RangeError('No stock')
  }
  print() {
    return 'no'
  }
}
for (const [method, path] of [['list', ''], ['pay', 'pay'], ['print', 'print']] as const) Get(path)(Orders.prototype, method, Object.getOwnPropertyDescriptor(Orders.prototype, method)!)
HttpCode(500)(Orders.prototype, 'print', Object.getOwnPropertyDescriptor(Orders.prototype, 'print')!)
Controller('orders')(Orders)
class AppModule {}
Module({ imports: [VigieModule.forRoot({ service: 'shop', pretty: false })], controllers: [Orders] })(AppModule)

test('a test hears the requests of the app and its own events, each with its level', async () => {
  const app = await NestFactory.create(AppModule, { logger: false })
  await app.listen(0, '127.0.0.1')
  using telemetry = vigie.test()
  try {
    for (const path of ['orders', 'orders/pay', 'orders/print']) await (await fetch(`${await app.getUrl()}/${path}`)).text()
    await runWithEvent({ operation: 'stock.count', message: 'Counted' }, () => {})
    for (let i = 0; i < 100 && telemetry.requests.length < 3; i++) await Bun.sleep(10)
  } finally {
    await app.close()
  }
  expect(telemetry.requests).toMatchObject([
    { adapter: '@vigiejs/nestjs', method: 'GET', route: '/orders', status: 200, event: { level: 'warn', outcome: 'succeeded', audit: { action: 'orders.read', outcome: 'success' } } },
    { route: '/orders/pay', status: 500, event: { level: 'error', outcome: 'failed', error: { name: 'RangeError' } } },
    { route: '/orders/print', status: 500, event: { level: 'error', outcome: 'failed', reason: 'HTTP_500' } },
  ])
  expect(telemetry.lines).toMatchObject([{ event: { operation: 'orders.warm', requestId: telemetry.requests[0]!.event.requestId } }, { level: 'info', message: 'Counted', event: { operation: 'stock.count' } }])
})
