/** An app that writes with its own evlog, with its own drain and its own mask, and has Vigie too. Run by own-logger.test.ts. */
import { createLogger, initLogger, log } from 'evlog'
import { start } from '@vigiejs/adonis/start'

const own = []
const begin = () =>
  initLogger({ env: { service: 'shop-own', environment: 'production' }, pretty: false, silent: true, redact: { builtins: false, paths: ['coupon'] }, drain: ({ event }) => void own.push(event) })
if (process.env.OWN === 'before') begin()
await start(() => import('./config.js'))
const { runWithEvent, useLogger } = await import('@vigiejs/adonis')
const { Ignitor } = await import('@adonisjs/core')
const { defineConfig: defineEncryption, drivers } = await import('@adonisjs/core/encryption')
const { defineConfig: defineHttp } = await import('@adonisjs/core/http')
const { defineConfig: defineLogger, targets } = await import('@adonisjs/core/logger')
const { default: config } = await import('./config.js')
const ignitor = new Ignitor(new URL('.', import.meta.url), { importer: (path) => import(path) }).tap((app) => {
  app.useConfig({
    app: { appKey: 'a'.repeat(32), http: defineHttp({}) },
    encryption: defineEncryption({ default: 'gcm', list: { gcm: drivers.aes256gcm({ id: 'gcm', keys: ['a'.repeat(32)] }) } }),
    logger: defineLogger({ default: 'app', loggers: { app: { enabled: false, transport: { targets: [targets.file({ destination: 1 })] } } } }),
    vigie: config,
  })
  app.rcContents({ providers: [() => import('@adonisjs/core/providers/app_provider'), () => import('@vigiejs/adonis/vigie_provider')], commands: [] })
})
const app = ignitor.createApp('console')
await app.init()
await app.boot()
if (process.env.OWN === 'after') begin()

await runWithEvent({ operation: 'orders.pay' }, () => {
  useLogger().set({ order: { id: 7 }, buyer: 'ada@shop.example' })
  log.info({ action: 'stock.read', coupon: 'SPRING', buyer: 'ada@shop.example' })
  const line = createLogger({ action: 'stock.kept' })
  line.set({ coupon: 'SPRING' })
  line.emit()
})
await app.terminate()
process.stdout.write(`${JSON.stringify(own)}\n`, () => process.exit())
