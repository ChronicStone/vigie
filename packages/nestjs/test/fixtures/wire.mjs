/** All that an app on Nest says in a day: requests, jobs, a schedule. Run by events.test.ts, which reads what left. */
import '@vigiejs/nestjs/register'
import 'reflect-metadata'
import { get } from 'node:http'
import { Readable } from 'node:stream'
import { Controller, ForbiddenException, Get, Injectable, Module, StreamableFile } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { runJob, runWithEvent, useLogger, VigieJob, VigieModule } from '@vigiejs/nestjs'
import { event, money, text, defineEntity, vigie } from '@vigiejs/sdk'
import { broken, sayAll } from '../../../../test/fixtures/said.js'

const on = (type, method, decorator) => {
  const own = Object.getOwnPropertyDescriptor(type.prototype, method)
  Object.defineProperty(type.prototype, method, decorator(type.prototype, method, own) ?? own)
}
const wait = (ms) => new Promise((done) => setTimeout(done, ms))
const { paid } = vigie.events('order', { paid: event({ order: text(), total: money('EUR') }) })

class Shop {
  orders() {
    sayAll(useLogger())
    return { ok: true }
  }
  quiet() {
    return 'ok'
  }
  health() {
    return 'ok'
  }
  refused() {
    useLogger().set({ outcome: 'denied', reason: 'NOT_YOURS' })
    throw new ForbiddenException('This order is of Ada Lovelace')
  }
  failed() {
    throw broken()
  }
  caught() {
    useLogger().error(broken(), { shelf: 4 })
    useLogger().error('The label did not print')
    return 'ok'
  }
  level() {
    useLogger().setLevel('warn')
    return 'ok'
  }
  stream() {
    return new StreamableFile(Readable.from([Buffer.from('a'), Buffer.from('b')]))
  }
  async slow() {
    await wait(200)
    return 'ok'
  }
  async work() {
    paid.emit({ order: 'o_7', total: 12.5 })
    await vigie.run('labels.print', async () => useLogger().set({ labels: 2 }))
    await runJob({ kind: 'receipts.print', id: 'r_1', attempt: 2, key: 'order:o_7' }, ({ skip }) => skip('NO_PRINTER', 'the printer is off'))
    return 'ok'
  }
}
for (const name of ['quiet', 'health', 'refused', 'failed', 'caught', 'level', 'stream', 'slow', 'work']) on(Shop, name, Get(`/${name}`))
on(Shop, 'orders', Get('/orders/:id'))
Controller()(Shop)
class Labels {
  print() {
    useLogger().set({ labels: 3 })
  }
}
on(Labels, 'print', VigieJob('labels.again'))
Injectable()(Labels)
class App {}
Module({ controllers: [Shop], providers: [Labels], imports: [VigieModule.forRoot({ secrets: { paths: ['reset'] }, ...(process.env.NAMED && { definitions: () => defineEntity('order', { ids: ['route.params.id'] }) }) })] })(App)

const app = await NestFactory.create(App, { logger: false })
await app.listen(0, '127.0.0.1')
const { port } = app.getHttpServer().address()
const ask = (path) => fetch(`http://127.0.0.1:${port}${path}`, { headers: { 'user-agent': 'test' } }).then((answer) => answer.text())
const one = process.env.ONE
for (const path of one ? one.split(',') : ['/orders/7?token=SECRET', '/quiet', '/health', '/refused', '/failed', '/caught', '/level', '/stream', '/work', '/nowhere']) await ask(path)
if (!one) {
  await new Promise((done) => {
    const asked = get({ host: '127.0.0.1', port, path: '/slow' })
    asked.on('error', done)
    setTimeout(() => asked.destroy(), 50)
  })
  await wait(300)
  app.get(Labels).print()
  await runJob({ kind: 'invoices.sync', id: 'i_1', attempt: 1, queue: 'billing', waitMs: 40, integration: 'books' }, ({ log }) => sayAll(log))
  await runJob({ kind: 'invoices.sync', id: 'i_2', attempt: 1 }, async () => Promise.reject(broken())).catch(() => {})
  await runJob({ kind: 'invoices.sync', id: 'i_2', attempt: 2 }, ({ retry }) => retry('BOOKS_CLOSED'))
  await runWithEvent({ operation: 'prices.import', source: 'shelf' }, async (log) => {
    log.set({ rows: 3 })
    await runWithEvent({ operation: 'prices.check' }, () => useLogger().warn('One is odd', { odd: 1 }))
  })
  await runWithEvent({ operation: 'prices.export' }, () => {
    throw broken()
  }).catch(() => {})
  paid.emit({ order: 'o_8', total: 3 })
}
await wait(50)
await app.close()
process.exit()
