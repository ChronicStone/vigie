/** A shop on Nest whose logger is its own: evlog as evlog/nestjs gives it, nestjs-pino, or none. Run by ways.test.ts. */
import '@vigiejs/nestjs/register'
import 'reflect-metadata'
import { Controller, Get, Module, StreamableFile } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { runJob, VigieModule } from '@vigiejs/nestjs'
import * as sdk from '@vigiejs/sdk'
import { EvlogModule, useLogger } from 'evlog/nestjs'
import { createLoggerStorage } from 'evlog/toolkit/storage'
import { LoggerModule, PinoLogger as Pino } from 'nestjs-pino'
import { shop } from '../../../../../test/fixtures/ways.mjs'

const { WAY } = process.env
/** The one that `evlog/nestjs` has its logger in: the same name gives the same storage, so `useLogger()` works in a job too. */
const { storage } = createLoggerStorage('job', 'evlog:nestjs')
let pino
const { paths, ask } = shop({ sdk, runJob, evlogs: useLogger, storage, pino: () => pino })

class Orders {}
const answerOf = (said) => (said?.pipe ? new StreamableFile(said) : 'ok')
/** What a decorator does, for a file that no compiler reads. */
for (const [path, work] of Object.entries(paths)) {
  const name = path === '/orders/7' ? 'show' : path.slice(1)
  Object.defineProperty(Orders.prototype, name, { value: async () => answerOf(await work()), configurable: true, writable: true })
  Get(path.replace('/7', '/:id'))(Orders.prototype, name, Object.getOwnPropertyDescriptor(Orders.prototype, name))
}
Controller()(Orders)
class App {}
const ours = VigieModule.forRoot({ pretty: false })
const theirs = WAY === 'evlog' ? [EvlogModule.forRoot()] : WAY === 'pino' ? [LoggerModule.forRoot({ pinoHttp: { level: 'info' } })] : []
Module({ controllers: [Orders], imports: process.env.FIRST === 'theirs' ? [...theirs, ours] : [ours, ...theirs] })(App)

/** The adapter of Fastify is no part of this repository: its place is given. */
const { FASTIFY } = process.env
const on = FASTIFY ? [new (await import(FASTIFY)).FastifyAdapter()] : []
const app = await NestFactory.create(App, ...on, { logger: false })
if (WAY === 'pino') pino = await app.resolve(Pino)
await app.listen(0, '127.0.0.1')
await ask(app.getHttpServer().address().port)
await app.close()
process.exit()
