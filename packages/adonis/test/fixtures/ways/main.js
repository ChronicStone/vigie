/** A shop whose logger is its own: evlog by `log.js`, pino as Adonis has it, or none. Run by ways.test.ts. */
import { start } from '@vigiejs/adonis/start'
import { shop } from '../../../../../test/fixtures/ways.mjs'

const { WAY } = process.env
await start(() => import('./config.js'))
const { runJob } = await import('@vigiejs/adonis')
const { storage, useLogger } = await import('./log.js')
const { Ignitor } = await import('@adonisjs/core')
const { defineConfig: defineEncryption, drivers } = await import('@adonisjs/core/encryption')
const { defineConfig: defineHttp, ExceptionHandler } = await import('@adonisjs/core/http')
const { default: config } = await import('./config.js')

let pino
const { paths, ask } = shop({ sdk: await import('@vigiejs/sdk'), runJob, evlogs: useLogger, storage, pino: () => pino })
const ignitor = new Ignitor(new URL('.', import.meta.url), { importer: (path) => import(path) }).tap((app) => {
  app.useConfig({
    app: { appKey: 'a'.repeat(32), http: defineHttp({ generateRequestId: true }) },
    encryption: defineEncryption({ default: 'gcm', list: { gcm: drivers.aes256gcm({ id: 'gcm', keys: ['a'.repeat(32)] }) } }),
    logger: { default: 'app', loggers: { app: { enabled: WAY === 'pino', name: 'shop', level: 'info' } } },
    vigie: config,
  })
  app.rcContents({ providers: [() => import('@adonisjs/core/providers/app_provider'), () => import('@adonisjs/otel/otel_provider'), () => import('@vigiejs/adonis/vigie_provider')], commands: [] })
  void app.booted(async () => {
    const [router, server] = [await app.container.make('router'), await app.container.make('server')]
    pino = await app.container.make('logger')
    server.use([() => import('@vigiejs/adonis/vigie_middleware'), ...(WAY === 'evlog' ? [() => import('./log.js')] : [])])
    server.errorHandler(async () => ({ default: ExceptionHandler }))
    router.use([() => import('@adonisjs/otel/otel_middleware')])
    for (const [path, work] of Object.entries(paths)) {
      const route = router.get(path.replace('/7', '/:id'), async ({ response }) => {
        const said = await work()
        return said?.pipe ? response.stream(said) : 'ok'
      })
      if (path === '/orders/7') route.as('orders.show')
    }
  })
})
await ignitor.httpServer().start()
const app = ignitor.getApp()
await ask((await app.container.make('server')).getNodeServer().address().port)
await app.terminate()
process.exit()
