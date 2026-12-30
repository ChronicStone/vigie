# @vigiejs/nestjs

Sends a NestJS app's requests, errors, traces and background jobs to [Vigie](https://github.com/ChronicStone/vigie), self-hosted telemetry you run yourself.

```sh
npx @vigiejs/nestjs init
```

That is the whole setup. It installs the package, finds the Vigie running on your machine (or asks where yours runs), adds two lines to your app, writes `VIGIE_URL` and `VIGIE_KEY` to `.env`, and sends a test event. With a Vigie on a server, it opens a page where someone signed in allows the app: nobody copies a key.

In CI, or anywhere without a browser:

```sh
npx @vigiejs/nestjs init --url=https://vigie.example.com --key=vk_…
```

## The two lines

```ts
// src/main.ts: first line, so traces start before Nest loads
import '@vigiejs/nestjs/register'
```

```ts
// src/app.module.ts
@Module({ imports: [VigieModule.forRoot()] })
export class AppModule {}
```

`forRoot()` needs no option. It reads `VIGIE_URL`, `VIGIE_KEY` and `NODE_ENV`, and the name and version from `package.json`. It loads `.env` itself when nothing else has.

## What you get

Every request becomes one event: method, the route as written in the controller (`/orders/:id/checkout`), the handler (`OrdersController.checkout`), status, outcome, duration, the signed-in user's id, and its trace. A 404 is recorded too. Add what matters to you from anywhere in the request:

```ts
import { text, vigie } from '@vigiejs/nestjs'

const about = vigie.context({ 'order.id': text() })

@Post(':id/checkout')
async checkout(@Param('id') id: string) {
  const order = await this.orders.checkout(id)
  about.set({ 'order.id': id })
  return order
}
```

Every BullMQ `@Processor` is recorded by itself, under the name of its class, with the job's id, try, queue and the wait when known. `@VigieJob` gives it another name, and records any other method. Throwing marks the try failed; `skipRun()` and `retryRun()` say why it did not run:

```ts
import { skipRun, VigieJob } from '@vigiejs/nestjs'

@Processor('emails')
export class EmailsProcessor extends WorkerHost {
  @VigieJob('emails.send', { integration: 'postwing' })
  async process(job: Job<{ to: string; unsubscribed: boolean }>) {
    if (job.data.unsubscribed) return skipRun('UNSUBSCRIBED')
    await this.postwing.send(job.data.to)
  }
}
```

Every message of `@nestjs/outbox` is a run too, under the name of its topic, with nothing to write: the request that added it, its wait, each handler and its queries, its tries, and why it became a dead letter. A message that was rolled back is never shown. Requests add a `traceparent` header to their messages, so that a relay in another app knows where they come from; the payload is left alone and does not leave the app. With `allow: { jobs: true }` and `VIGIE_ANSWERS`, people can queue a dead letter again or delete it from Vigie.

Every `@Cron`, `@Interval` and `@Timeout` of `@nestjs/schedule` is a run each time it starts, as `Reports.nightly`, and Vigie knows when the next one is due, so that one that did not come shows. Those the app makes while it runs with `registry.addCronJob('rates.sync', job)` have the name they were given there. `@VigieJob` gives another name here too.

Use `vigie.run("reports.nightly", { is: "cron" }, report)` from `@vigiejs/sdk` for a standalone script. Nest’s `Logger` and nestjs-pino need no setup. [Follow an order](https://vigie.chronicstone.dev/docs/start/nestjs) through an outbox and BullMQ.

Traces come from OpenTelemetry, which is in this package with nothing else to install: HTTP, Express, Fastify, Postgres, MySQL, Redis, gRPC and more. Each library is only loaded when your app uses it.

## Your words, and what only you know

One file names what Vigie already sees, by your own classes and routes. Nothing changes in the app:

```ts
// vigie.ts
import { defineEntity, defineJob, defineRoute } from '@vigiejs/sdk'
import { OrdersController } from './orders/orders.controller.js'
import { SendInvoice } from './billing/send-invoice.processor.js'

export const order = defineEntity('order', { label: 'Orders' })
defineRoute([OrdersController, 'pay'], { owner: 'Checkout', within: '800ms' })
defineJob(SendInvoice, { owner: 'Billing', title: ({ payload }) => `Invoice of ${payload.orderId}` })
```

`npx @vigiejs/cli check --against` tries it on what your app really sent, and `apply` uses it. [Name what Vigie sees](https://vigie.chronicstone.dev/docs/reference/code) has the rest.

An [event with a type](https://vigie.chronicstone.dev/docs/reference/events) needs no setup here: the package connects `@vigiejs/sdk` for you. It arrives with the request or the run it was said in, its try, and who asked for it, also when a worker runs it a day later:

```ts
bank.answered.emit({ orderId, result })
customer.set({ 'workspace.accountId': company.id, plan: company.plan }) // on every request and run from here on
```

## Options

All optional, in `VigieModule.forRoot({ … })`:

| Option | Default | What it does |
|---|---|---|
| `url` | `VIGIE_URL` | Where Vigie runs. Empty sends nothing, as in tests. |
| `key` | `VIGIE_KEY` | The ingest key. A Vigie on your machine needs none. |
| `service` | `VIGIE_SERVICE`, `OTEL_SERVICE_NAME`, `APP_NAME`, then `package.json` name | How the app appears in Vigie. |
| `environment` | `VIGIE_ENVIRONMENT`, `APP_ENV`, then `NODE_ENV` | `production`, `staging` or `development`. |
| `release` | `VIGIE_RELEASE`, `APP_VERSION`, then `package.json` version | Shown on each event, for "since which release". |
| `ignore.paths` | `['/health']` | Requests to skip. |
| `secrets.paths` | `[]` | Path segments followed by a secret, such as `webhooks` for `/webhooks/:token`. Masked before anything leaves the app. |
| `secrets.query` | `[]` | Names of a query whose value is a secret, such as `code` for `/callback?code=…`. `token`, `password`, `signature` and the like always are. |
| `pretty` | on outside production | Print each event in the terminal too. |
| `definitions` | | `() => import('./vigie.js')`: what it names is sent, and your Vigie can call its `load` and its buttons. |
| `answers` | `VIGIE_ANSWERS` | The public key of the Vigie that may call them. Without it, the app answers nothing. |

Set `VIGIE_TRACES_OFF=1` to keep the events and turn tracing off.

Use `own: ["api.shop.example"]` to carry traces to your own public services. Name external [providers](https://vigie.chronicstone.dev/docs/start/providers) in `providers`. Your [logger](https://vigie.chronicstone.dev/docs/start/loggers) sends its lines automatically. Set `follow: { logs: false }` to leave them out.

Vigie records requests and jobs even without a logger. If the shop uses evlog, keep [EvlogModule](https://vigie.chronicstone.dev/docs/start/nestjs#your-logger) in the app. Its fields appear on the request and its messages in the trace.

## Requirements

NestJS 11 or 12 on Express or Fastify. Node 22.12 or later.

## License

MIT
