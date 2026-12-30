import type { AddressInfo } from 'node:net'
import { Ignitor } from '@adonisjs/core'
import { defineConfig as defineEncryption, drivers } from '@adonisjs/core/encryption'
import { Exception } from '@adonisjs/core/exceptions'
import { defineConfig as defineHttp, ExceptionHandler } from '@adonisjs/core/http'
import { runJob } from '@vigiejs/adonis'
import config from './config.ts'

const ignitor = new Ignitor(new URL('.', import.meta.url), { importer: (path: string) => import(path) }).tap((app) => {
  app.useConfig({
    app: { appKey: 'a'.repeat(32), http: defineHttp({ trustProxy: () => true, generateRequestId: true }) },
    encryption: defineEncryption({ default: 'gcm', list: { gcm: drivers.aes256gcm({ id: 'gcm', keys: ['a'.repeat(32)] }) } }),
    logger: { default: 'app', loggers: { app: { enabled: true, name: 'shop', level: 'info' }, mails: { enabled: true, name: 'mails', level: 'warn', redact: ['card', 'buyer.name'], serializers: { iban: () => '***' } } } },
    vigie: config,
  })
  app.rcContents({ providers: [() => import('@adonisjs/core/providers/app_provider'), () => import('@adonisjs/otel/otel_provider'), () => import('@vigiejs/adonis/vigie_provider')], commands: [] } as never)
  void app.booted(async () => {
    const [router, server, loggers] = [await app.container.make('router'), await app.container.make('server'), await app.container.make('logger')]
    server.use([() => import('@vigiejs/adonis/vigie_middleware')])
    server.errorHandler(async () => ({ default: ExceptionHandler }))
    router.use([() => import('@adonisjs/otel/otel_middleware')])
    router.get('/health', ({ logger }) => logger.info('from the health check'))
    router.get('/pay', ({ logger }) => {
      logger.info({ order: 7, card: { last: 4242 } }, 'paid by %s', 'card')
      logger.debug('hidden by its level')
      loggers.use('mails' as never).warn({ order: 7, card: 'raw-card', iban: 'raw-iban', buyer: { name: 'raw-name' } }, 'no receipt')
      loggers.use('mails' as never).info('hidden by its own level')
    })
    router.get('/taken', () => {
      throw new Exception('Ada Lovelace has this number', { status: 409, code: 'E_TAKEN' })
    })
    router.get('/broken', () => {
      throw new Error('No stock')
    })
    const logger = await app.container.make('logger')
    router.get('/job', () => runJob({ kind: 'receipts.print', id: 'r_1' }, async () => void logger.info('printing')))
  })
})
await ignitor.httpServer().start()
const app = ignitor.getApp()!
;(await app.container.make('logger')).info('open')
const { port } = (await app.container.make('server')).getNodeServer()!.address() as AddressInfo
for (const path of ['/pay', '/taken', '/broken', '/health', '/job']) await fetch(`http://127.0.0.1:${port}${path}`)
await new Promise((done) => setTimeout(done, 300))
if (process.env.STOPS) {
  // As `bin/server.ts` has it: nothing says `process.exit`.
  app.listenOnce('SIGTERM', () => void app.terminate())
  console.log('TOLD')
  process.kill(process.pid, 'SIGTERM')
} else {
  await app.terminate()
  process.exit()
}
