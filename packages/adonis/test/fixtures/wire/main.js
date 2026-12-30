/** All that an app on Adonis says in a day: requests, jobs, a command, an e-mail. Run by events.test.ts, which reads what left. */
import { Readable } from 'node:stream'
import { get } from 'node:http'
import { start } from '@vigiejs/adonis/start'

await start(() => import('./config.js'))
const { runJob, runWithEvent, useLogger, getActiveLogger } = await import('@vigiejs/adonis')
const { event, money, text, vigie } = await import('@vigiejs/sdk')
const { Exception } = await import('@adonisjs/core/exceptions')
const { BaseCommand, ListLoader } = await import('@adonisjs/core/ace')
const { BaseMail, MailManager } = await import('@adonisjs/mail')
const { Ignitor } = await import('@adonisjs/core')
const { defineConfig: defineEncryption, drivers } = await import('@adonisjs/core/encryption')
const { defineConfig: defineHttp } = await import('@adonisjs/core/http')
const { broken, sayAll } = await import('../../../../../test/fixtures/said.js')
const { default: config } = await import('./config.js')

class WelcomeMail extends BaseMail {
  subject = 'Hello Ada'
  prepare() {
    this.message.to('ada@shop.example').text('4821')
  }
}
class Greet extends BaseCommand {
  static commandName = 'people:greet'
  static options = { startApp: true }
  async run() {
    useLogger().set({ greeted: 2 })
  }
}
const mailer = new MailManager({ emit() {} }, { default: 'smtp', from: 'shop@shop.example', mailers: { smtp: () => ({ send: async () => ({ messageId: '1', envelope: {}, original: {} }), close: async () => {} }) } })
const { paid } = vigie.events('order', { paid: event({ order: text(), total: money('EUR') }) })

const ignitor = new Ignitor(new URL('.', import.meta.url), { importer: (path) => import(path) }).tap((app) => {
  app.useConfig({
    app: { appKey: 'a'.repeat(32), http: defineHttp({ generateRequestId: true }) },
    encryption: defineEncryption({ default: 'gcm', list: { gcm: drivers.aes256gcm({ id: 'gcm', keys: ['a'.repeat(32)] }) } }),
    logger: { default: 'app', loggers: { app: { enabled: false } } },
    vigie: config,
  })
  app.rcContents({ providers: [() => import('@adonisjs/core/providers/app_provider'), () => import('@vigiejs/adonis/vigie_provider')], commands: [] })
  app.booting(() => app.container.singleton('mail.manager', () => mailer))
  void app.booted(async () => {
    const [router, server] = [await app.container.make('router'), await app.container.make('server')]
    server.use([() => import('@vigiejs/adonis/vigie_middleware')])
    router.get('/orders/:id', ({ log }) => (sayAll(log), { ok: true })).as('orders.read')
    router.get('/quiet', () => 'ok')
    router.get('/health', () => 'ok')
    router.get('/refused', ({ log }) => {
      log.set({ outcome: 'denied', reason: 'NOT_YOURS' })
      throw new Exception('This order is of Ada Lovelace', { status: 403, code: 'E_NOT_YOURS' })
    })
    router.get('/failed', () => {
      throw broken()
    })
    router.get('/caught', ({ log, response }) => {
      log.error(broken(), { shelf: 4 })
      log.error('The label did not print')
      return response.status(200).send('ok')
    })
    router.get('/level', ({ log }) => (log.setLevel('warn'), 'ok'))
    router.get('/stream', ({ response }) => response.stream(Readable.from(['a', 'b', 'c'])))
    router.get('/slow', () => new Promise((done) => setTimeout(done, 200, 'ok')))
    router.get('/work', async () => {
      await (await app.container.make('mail.manager')).send(new WelcomeMail())
      paid.emit({ order: 'o_7', total: 12.5 })
      await vigie.run('labels.print', async () => getActiveLogger().set({ labels: 2 }))
      await runJob({ kind: 'receipts.print', id: 'r_1', attempt: 2, key: 'order:o_7' }, ({ skip }) => skip('NO_PRINTER', 'the printer is off'))
      return 'ok'
    })
  })
})

const quiet = process.env.ONE
const wait = (ms) => new Promise((done) => setTimeout(done, ms))
await ignitor.httpServer().start()
const app = ignitor.getApp()
const { port } = (await app.container.make('server')).getNodeServer().address()
const ask = (path) => fetch(`http://127.0.0.1:${port}${path}`, { headers: { 'user-agent': 'test' } }).then((answer) => answer.text())
for (const path of quiet ? quiet.split(',') : ['/orders/7?token=SECRET', '/quiet', '/health', '/refused', '/failed', '/caught', '/level', '/stream', '/work', '/nowhere']) await ask(path)
if (!quiet) {
  await new Promise((done) => {
    const asked = get({ host: '127.0.0.1', port, path: '/slow' })
    asked.on('error', done)
    setTimeout(() => asked.destroy(), 50)
  })
  await wait(300)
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
  await (await app.container.make('mail.manager')).send(new WelcomeMail())
  paid.emit({ order: 'o_8', total: 3 })
  const ace = await app.container.make('ace')
  ace.addLoader(new ListLoader([Greet]))
  await ace.exec('people:greet', [])
}
await wait(50)
await app.terminate()
process.exit()
