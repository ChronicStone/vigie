# @vigiejs/adonis

Sends an Adonis app's requests, errors and jobs to [Vigie](../../README.md), self-hosted telemetry for Adonis apps.

```sh
node ace add @vigiejs/adonis
```

That is the whole setup. It finds the Vigie running on your machine (or asks where yours runs), starts it first with `otel.ts`, registers one middleware, writes `VIGIE_URL` and `VIGIE_KEY`, and sends a test event. With a Vigie on a server, it opens a page where someone signed in allows the app: nobody copies a key.

In CI, or anywhere without a browser:

```sh
node ace configure @vigiejs/adonis --url=https://vigie.example.com --key=vk_…
```

## What you get

Every request becomes one event: method, route, status, outcome, duration, the signed-in user's id, and the trace it belongs to. Add what matters to you:

```ts
import { text, vigie } from '@vigiejs/adonis'

const about = vigie.context({ 'order.id': text() })

router.post('/orders', async ({ request }) => {
  const order = await Order.create(request.all())
  about.set({ 'order.id': String(order.id) })
  return order
})
```

Every job of `@adonisjs/queue` is recorded by itself, under the name of its class. So is every run of `adonis-outbox`, with nothing to write: the request that recorded it, each try, its schedule, the switch it waits behind, what it sent, and who cancelled or requeued it. A job whose transaction is rolled back is never shown. [Follow an outbox](https://vigie.chronicstone.dev/docs/start/workers#outboxes) has the details. For another queue or a cron, use [vigie.run](https://vigie.chronicstone.dev/docs/start/workers).

```ts
import { vigie } from '@vigiejs/sdk'

await vigie.run('invoices.sync', { is: 'cron' }, syncInvoices)
```

## Your words, and what only you know

One file names what Vigie already sees, by your own classes and routes. Nothing changes in the app:

```ts
// vigie.ts
import { defineEntity, defineJob, defineRoute } from '@vigiejs/sdk'
import SendInvoice from '#jobs/send_invoice'

export const order = defineEntity('order', { label: 'Orders' })
defineRoute('orders.pay', { owner: 'Checkout', within: '800ms' }) // completes from your routes, in Adonis 7
defineJob(SendInvoice, { owner: 'Billing', title: ({ payload }) => `Invoice of ${payload.orderId}` })
```

`npx @vigiejs/cli check --against` tries it on what your app really sent, and `apply` uses it. [Name what Vigie sees](https://vigie.chronicstone.dev/docs/reference/code) has the rest.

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
| `service`, `environment`, `release` | How the app appears in Vigie. Read from `VIGIE_SERVICE`, `VIGIE_ENVIRONMENT`, `VIGIE_RELEASE`. |
| `ignore.paths` | Requests to skip, such as `/health`. |
| `secrets.paths` | Path segments followed by a secret, such as `webhooks` for `/webhooks/:token`. Masked before anything leaves the app. |
| `secrets.query` | Names of a query whose value is a secret, such as `code` for `/callback?code=…`. `token`, `password`, `signature` and the like always are. |
| `user` | Who asks, by an id, when your app has a sign-in of its own: `(ctx) => ctx.session.get('userId')`. Known already with `@adonisjs/auth`. |
| `pretty` | Print each event in the terminal too. On outside production, unless your app has evlog, which prints its own. |
| `definitions` | `() => import('#vigie')`: what it names is sent, and your Vigie can call its `load` and its buttons. |
| `answers` | The public key of the Vigie that may call them. `VIGIE_ANSWERS` when left out. Without it, the app answers nothing. |
| `allow` | What people may do from Vigie to `adonis-outbox`: `switches` to turn its switches, `jobs` to queue one again, cancel it, ignore it or run it now. Needs `answers`. |

The installer writes `otel.ts` at the app root. It loads `config/vigie.ts` before the server starts. OpenTelemetry comes with this package, and query counts and repeated queries appear automatically. An app from 2.3 goes on with its `config/otel.ts` and `@adonisjs/otel`. `npx @vigiejs/cli upgrade` takes both out, when nobody wrote in that file.

Use `ignore.commands` for Ace commands, `ignore.mail` for mail and [relay](https://vigie.chronicstone.dev/docs/start/relay) for pages that cannot reach Vigie. Both `logger` and `ctx.logger` keep their usual output.

Use `own: ["api.shop.example"]` to carry traces to your own public services. Name external [providers](https://vigie.chronicstone.dev/docs/start/providers) in `providers`. Your [logger](https://vigie.chronicstone.dev/docs/start/loggers) sends its lines automatically. Set `follow: { logs: false }` to leave them out.

Vigie records requests and jobs even without a logger. If the shop uses evlog, keep its [AdonisJS middleware](https://vigie.chronicstone.dev/docs/start/adonis#your-logger). Its fields appear on the request and its messages in the trace.

## Requirements

Adonis 6 or 7, Node 22 or later.

## License

MIT
