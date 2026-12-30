import { configProvider, Ignitor } from '@adonisjs/core'
import { defineConfig as defineEncryption, drivers } from '@adonisjs/core/encryption'
import { defineConfig as defineHttp } from '@adonisjs/core/http'
import { defineConfig as defineLogger, targets } from '@adonisjs/core/logger'
import { createMemoryAdapter, createMemoryDeliveryStore, createMemoryInboxStore, defineTasks, DeliveryRunner, deliveryTaskOutcome, taskDone } from 'adonis-outbox/core'
import config from './config.js'

const { TELEMETRY, IS_WORKING, DELIVERS } = process.env
const registry = defineTasks()({
  'labels.print': { handler: async () => Promise.reject(Object.assign(new TypeError('No such printer'), { code: 'E_PRINTER' })) },
  'labels.count': { handler: async () => taskDone() },
  // It sends with the delivery of the package, which tells the log of the outbox what failed, and answers that it is to be tried again.
  'notice.deliver': { handler: async () => deliveryTaskOutcome(await (await deliveries()).run({ id: 'd_1', plan: async () => ({ messages: refused.map((message, at) => ({ recipient: `r_${at}`, prepare: async () => ({ send: async () => Promise.reject(Object.assign(new RangeError(message), { code: 'E_MAILBOX' })) }) })) }) })) },
})
const refused = Array.from({ length: Number(DELIVERS ?? 0) }, (_, at) => (at ? `Mailbox ${at + 1} is away` : 'The mailbox is away'))
/** With the telemetry that the outbox has, as an app makes it. */
async function deliveries() {
  const store = createMemoryDeliveryStore()
  await store.add({ id: 'd_1' })
  const { telemetry } = (await app.container.make('outbox')).config
  return new DeliveryRunner({ name: 'notice.deliver', store, telemetry, mayHaveLeft: () => false, sequentialMessages: true })
}
const adapter = createMemoryAdapter()
/** A database without its tables, as that of a build. */
const reads = []
if (IS_WORKING !== '1') for (const name of ['summarizeKinds', 'countByKind', 'getTask', 'overview']) if (name in adapter) adapter[name] = async () => (reads.push(name), Promise.reject(new Error(`relation of ${name} does not exist`)))
const telemetry = { none: undefined, quiet: { getActiveCause: () => 'app' }, built: () => ({ getActiveCause: () => 'app' }) }[TELEMETRY ?? 'none']
const ignitor = new Ignitor(new URL('.', import.meta.url), { importer: (path) => import(path) }).tap((app) => {
  app.useConfig({
    app: { appKey: 'a'.repeat(32), http: defineHttp({}) },
    encryption: defineEncryption({ default: 'gcm', list: { gcm: drivers.aes256gcm({ id: 'gcm', keys: ['a'.repeat(32)] }) } }),
    logger: defineLogger({ default: 'app', loggers: { app: { enabled: true, level: 'info', transport: { targets: [targets.file({ destination: 1 })] } } } }),
    outbox: { tasks: registry, driver: configProvider.create(async () => ({ adapter, inboxStore: createMemoryInboxStore(adapter.database) })), telemetry, hooks: { onSettled: async () => Promise.reject(new RangeError('The board is away')) } },
    vigie: config,
  })
  app.rcContents({ providers: [() => import('@adonisjs/core/providers/app_provider'), () => import('@vigiejs/adonis/vigie_provider'), () => import('adonis-outbox/provider')], commands: [] })
})
const app = ignitor.createApp('console')
await app.init()
await app.boot()
const outbox = await app.container.make('outbox')
const worker = await app.container.make('outbox.worker')
for (const kind of refused.length ? ['notice.deliver'] : ['labels.print', 'labels.count']) await outbox.recordStandalone({ kind, key: `${kind}:1`, createdBy: 'test' })
await worker.processDue()
// How the outbox stands is first asked after a second.
await new Promise((done) => setTimeout(done, 1_300))
await app.terminate()
process.stdout.write(`reads: ${reads.join()}\n`, () => process.exit())
