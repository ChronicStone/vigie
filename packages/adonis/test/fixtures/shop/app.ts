import { type IncomingMessage, request as call } from 'node:http'
import type { AddressInfo } from 'node:net'
import { BaseCommand, ListLoader } from '@adonisjs/core/ace'
import { defineConfig as defineEncryption, drivers } from '@adonisjs/core/encryption'
import { defineConfig as defineHttp } from '@adonisjs/core/http'
import { Ignitor } from '@adonisjs/core'
import { BaseMail, MailManager } from '@adonisjs/mail'
import { runJob, useLogger } from '@vigiejs/adonis'
import { vigie } from '@vigiejs/sdk'
import { Redis } from 'ioredis'
import pg from 'pg'
import config from './config.ts'

class ReceiptMail extends BaseMail {
  subject = 'Your order, Ann'
  prepare() {
    this.message.to('ann@customer.example').text('door-4821')
  }
}
const mailer = new MailManager({ emit() {} } as never, { default: 'smtp', from: 'shop@shop.example', mailers: { smtp: (() => ({ send: async () => ({ messageId: '1', envelope: {}, original: {} }), close: async () => {} })) as never } })
class Greet extends BaseCommand {
  static commandName = 'people:greet'
  static options = { startApp: true }
  async run() {
    useLogger().set({ greeted: 2 })
  }
}
class Quiet extends BaseCommand {
  static commandName = 'quiet'
  static options = { startApp: true }
  async run() {}
}

export async function run(argv: string[]) {
  const [database, cache, parcelo] = [process.env.PG_PORT, process.env.REDIS_PORT, process.env.PROVIDER_PORT].map(Number)
  const pool = new pg.Pool({ host: '127.0.0.1', port: database, user: 'shop', database: 'shop' })
  const keys = new Redis({ host: '127.0.0.1', port: cache, enableReadyCheck: false })
  const ignitor = new Ignitor(new URL('.', import.meta.url), { importer: (path: string) => import(path) }).tap((app) => {
    app.useConfig({
      app: { appKey: 'a'.repeat(32), http: defineHttp({ trustProxy: () => true, generateRequestId: true }) },
      encryption: defineEncryption({ default: 'gcm', list: { gcm: drivers.aes256gcm({ id: 'gcm', keys: ['a'.repeat(32)] }) } }),
      logger: { default: 'app', loggers: { app: { enabled: false } } },
      vigie: config,
    })
    app.rcContents({
      providers: [() => import('@adonisjs/core/providers/app_provider'), () => import('@adonisjs/otel/otel_provider'), () => import('@vigiejs/adonis/vigie_provider'), { file: () => import('@adonisjs/core/providers/repl_provider'), environment: ['repl'] }],
      commands: [],
    } as never)
    app.booting(() => app.container.singleton('mail.manager' as never, () => mailer as never))
    void app.booted(async () => {
      const [router, server] = [await app.container.make('router'), await app.container.make('server')]
      server.use([() => import('@vigiejs/adonis/vigie_middleware')])
      router.use([() => import('@adonisjs/otel/otel_middleware')])
      router.get('/health', () => 'ok')
      router.get('/reset/:token', () => 'ok')
      router.post('/orders/:id/pay', async ({ params }) => {
        await pool.query('select * from orders where mail = $1', ['ann@customer.example'])
        await keys.get('session:8f2c11d0aa42b7e9')
        await (await fetch(`http://127.0.0.1:${parcelo}/charges/ch_31?to=ann@customer.example`)).text()
        await new Promise<void>((done) => call({ host: 'api.parcelo.example', port: parcelo, path: '/labels/PL-8812?to=ann@customer.example', method: 'POST', lookup: ((_: string, how: { all?: boolean }, tell: (...of: unknown[]) => void) => (how.all ? tell(null, [{ address: '127.0.0.1', family: 4 }]) : tell(null, '127.0.0.1', 4))) as never }, (answer: IncomingMessage) => answer.resume().on('end', done)).end())
        await vigie.call('books', { operation: 'invoices.add', outcome: () => ({ failed: 'CLOSED_YEAR' }) }, async () => {})
        await ((await app.container.make('mail.manager' as never)) as MailManager<never>).send(new ReceiptMail())
        await runJob({ kind: 'receipts.print', id: 'r_1', attempt: 2, key: `order:${params.id}` }, ({ skip }) => skip('NO_PRINTER'))
        return { paid: true }
      })
    })
  })

  if (argv[0] === 'ace') {
    await ignitor.ace().configure(async (app) => void (await app.container.make('ace')).addLoader(new ListLoader([Greet, Quiet]))).handle(argv.slice(1))
    process.exit()
  }
  await ignitor.httpServer().start()
  const app = ignitor.getApp()!
  const { port } = ((await app.container.make('server')).getNodeServer()!.address() as AddressInfo)
  console.log(`HERE ${port}`)
  process.once('SIGTERM', () => void app.terminate().then(() => process.exit(0)))
}
