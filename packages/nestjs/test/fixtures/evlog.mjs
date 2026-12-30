/** An app that writes with its own evlog, with its own drain and its own mask, and has Vigie too. Run by own-logger.test.ts. */
import '@vigiejs/nestjs/register'
import 'reflect-metadata'
import { Module } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { runWithEvent, useLogger, VigieModule } from '@vigiejs/nestjs'
import { createLogger, initLogger, log } from 'evlog'

const own = []
const begin = () =>
  initLogger({ env: { service: 'shop-own', environment: 'production' }, pretty: false, silent: true, redact: { builtins: false, paths: ['coupon'] }, drain: ({ event }) => void own.push(event) })
if (process.env.OWN === 'before') begin()
class App {}
Module({ imports: [VigieModule.forRoot()] })(App)
const app = await NestFactory.createApplicationContext(App, { logger: false })
if (process.env.OWN === 'after') begin()

await runWithEvent({ operation: 'orders.pay' }, () => {
  useLogger().set({ order: { id: 7 }, buyer: 'ada@shop.example' })
  log.info({ action: 'stock.read', coupon: 'SPRING', buyer: 'ada@shop.example' })
  const line = createLogger({ action: 'stock.kept' })
  line.set({ coupon: 'SPRING' })
  line.emit()
})
await app.close()
process.stdout.write(`${JSON.stringify(own)}\n`, () => process.exit())
