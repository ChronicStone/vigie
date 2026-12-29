# @vigiejs/adonis

Sends an Adonis app's requests, errors and jobs to [Vigie](../../README.md), self-hosted telemetry for Adonis apps.

```sh
node ace add @vigiejs/adonis
```

That is the whole setup. It finds the Vigie running on your machine (or asks where yours runs), sets up traces with the official `@adonisjs/otel`, registers one middleware, writes `VIGIE_URL` and `VIGIE_KEY`, and sends a test event. With a Vigie on a server, it opens a page where someone signed in allows the app: nobody copies a key.

In CI, or anywhere without a browser:

```sh
node ace configure @vigiejs/adonis --url=https://vigie.example.com --key=vk_…
```

## What you get

Every request becomes one event: method, route, status, outcome, duration, the signed-in user's id, and the trace it belongs to. Add what matters to you:

```ts
router.post('/orders', async ({ request, log }) => {
  const order = await Order.create(request.all())
  log.set({ order: { id: order.id, total: order.total } })
  return order
})
```

Every job of `@adonisjs/queue` is recorded by itself, under the name of its class. So is every run of `adonis-outbox`, with nothing to write: the request that recorded it, each try, its schedule, the switch it waits behind, what it sent, and who cancelled or requeued it. A job whose transaction is rolled back is never shown. [Follow an outbox](https://vigie.chronicstone.dev/docs/start/workers#outboxes) has the details. Other background work goes through `runJob()`. Throwing marks the try failed; `skip()` and `retry()` say why it did not run:

```ts
import { runJob } from '@vigiejs/adonis'

await runJob({ kind: 'invoices.sync', id: job.id, attempt: job.attempts, integration: 'stripe' }, async ({ log, skip }) => {
  if (!account.stripeId) return skip('NO_STRIPE_ACCOUNT')
  const synced = await stripe.sync(account)
  log.set({ invoices: { synced } })
})
```

Anything else, a script or a cron, can be one event with `runWithEvent({ operation: 'reports.nightly' }, async (log) => …)`.

## Your words, and what only you know

One file names what Vigie already sees, by your own classes and routes. Nothing changes in the app:

```ts
// vigie.ts
import { vigie } from '@vigiejs/sdk'
import SendInvoice from '#jobs/send_invoice'

export const order = vigie.entity('order', { label: 'Orders' })
vigie.route('orders.pay', { owner: 'Checkout', within: '800ms' }) // completes from your routes, in Adonis 7
vigie.job(SendInvoice, { owner: 'Billing', title: ({ payload }) => `Invoice of ${payload.orderId}` })
```

`npx @vigiejs/cli check` tries it on what your app really sent, and `apply` uses it. [Name what Vigie sees](https://vigie.chronicstone.dev/docs/reference/code) has the rest.

An [event with a type](https://vigie.chronicstone.dev/docs/reference/events) needs no setup here: the package connects `@vigiejs/sdk` for you. It arrives with the request or the run it was said in, its try, and who asked for it, also when a worker runs it a day later:

```ts
bank.answered.emit({ orderId, result })
customer.set({ 'workspace.accountId': company.id, plan: company.plan }) // on every request and run from here on
```

## Config

`config/vigie.ts`, written by the installer:

| Option | What it does |
|---|---|
| `url` | Where Vigie runs. Empty sends nothing, as in tests. |
| `key` | The ingest key. A Vigie on your machine needs none. |
| `service`, `environment`, `version` | How the app appears in Vigie. Read from `APP_NAME`, `APP_ENV`, `APP_VERSION`. |
| `ignorePaths` | Requests to skip, such as `/health`. |
| `secretPaths` | Path segments followed by a secret, such as `webhooks` for `/webhooks/:token`. Masked before anything leaves the app. |
| `secretQuery` | Names of a query whose value is a secret, such as `code` for `/callback?code=…`. `token`, `password`, `signature` and the like always are. |
| `pretty` | Print each event in the terminal too. On outside production. |
| `definitions` | `() => import('#vigie')`: what it names is sent, and your Vigie can call its `load` and its buttons. |
| `answers` | The public key of the Vigie that may call them. `VIGIE_ANSWERS` when left out. Without it, the app answers nothing. |
| `allow` | What people may do from Vigie to `adonis-outbox`: `switches` to turn its switches, `jobs` to queue one again, cancel it, ignore it or run it now. Needs `answers`. |

For traces too, `config/otel.ts` needs `spanProcessors: [followQueries()]`, from `@vigiejs/adonis`. `node ace configure` writes it. Each request then also says how many queries it made, and the one it repeats. It also keeps out of your traces the values of a query, the secrets of an address, and what a refusal (400 to 499) said to its caller.

## Requirements

Adonis 6 or 7, Node 22 or later.

## License

MIT
