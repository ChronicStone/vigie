import { request } from 'node:http'
import { Ignitor } from '@adonisjs/core'
import { defineConfig as defineEncryption, drivers } from '@adonisjs/core/encryption'
import { defineConfig as defineHttp } from '@adonisjs/core/http'
import { defineConfig, runJob } from '@vigiejs/adonis'
import otel from './config/otel.js'

const { VIGIE_URL, PROVIDER_PORT } = process.env
const ignitor = new Ignitor(new URL('.', import.meta.url), { importer: (path) => import(path) }).tap((app) => {
  app.useConfig({
    app: { appKey: 'a'.repeat(32), http: defineHttp({}) },
    encryption: defineEncryption({ default: 'gcm', list: { gcm: drivers.aes256gcm({ id: 'gcm', keys: ['a'.repeat(32)] }) } }),
    logger: { default: 'app', loggers: { app: { enabled: false } } },
    otel: otel,
    vigie: defineConfig({ url: VIGIE_URL, service: 'shop-api', environment: 'production', providers: { 'api.parcelo.example': { name: 'parcelo', operations: { 'POST /labels/:id': 'labels.create' } } } }),
  })
  app.rcContents({ providers: [() => import('@adonisjs/core/providers/app_provider'), () => import('@adonisjs/otel/otel_provider'), () => import('@vigiejs/adonis/vigie_provider')], commands: [] })
})
const app = ignitor.createApp('console')
await app.init()
await app.boot()
await runJob({ kind: 'labels.print', id: 'l_1' }, () =>
  new Promise((done) => request({ host: 'api.parcelo.example', port: PROVIDER_PORT, path: '/labels/PL-8812?to=ann@customer.example&page=2', method: 'POST', lookup: (_, how, tell) => (how.all ? tell(null, [{ address: '127.0.0.1', family: 4 }]) : tell(null, '127.0.0.1', 4)) }, (answer) => answer.resume().on('end', done)).end()),
)
await app.terminate()
process.exit()
