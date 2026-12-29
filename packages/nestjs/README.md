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
import { useLogger } from '@vigiejs/nestjs'

@Post(':id/checkout')
async checkout(@Param('id') id: string) {
  const order = await this.orders.checkout(id)
  useLogger().set({ order: { id: order.id, total: order.total } })
  return order
}
```

Every BullMQ `@Processor` is recorded by itself, under the name of its class, with the job's id, try, queue and wait time. `@VigieJob` gives it another name, and records any other method. Throwing marks the try failed; `skipRun()` and `retryRun()` say why it did not run:

```ts
import { skipRun, useLogger, VigieJob } from '@vigiejs/nestjs'

@Processor('emails')
export class EmailsProcessor extends WorkerHost {
  @VigieJob('emails.send', { integration: 'postwing' })
  async process(job: Job<{ to: string; unsubscribed: boolean }>) {
    if (job.data.unsubscribed) return skipRun('UNSUBSCRIBED')
    useLogger().set({ email: { template: 'welcome' } })
    await this.postwing.send(job.data.to)
  }
}
```

Every message of `@nestjs/outbox` is a run too, under the name of its topic, with nothing to write: the request that added it, its wait, each handler and its queries, its tries, and why it became a dead letter. A message that was rolled back is never shown. Requests add a `traceparent` header to their messages, so that a relay in another app knows where they come from; the payload is left alone and does not leave the app. With `allow: { jobs: true }` and `VIGIE_ANSWERS`, people can queue a dead letter again or delete it from Vigie.

Every `@Cron`, `@Interval` and `@Timeout` of `@nestjs/schedule` is a run each time it starts, as `Reports.nightly`, and Vigie knows when the next one is due, so that one that did not come shows. Those the app makes while it runs with `registry.addCronJob('rates.sync', job)` have the name they were given there. `@VigieJob` gives another name here too.

Anything else, a script for example, can be one run with `runJob({ kind: 'reports.nightly' }, async ({ log }) => …)`.

Traces come from the standard OpenTelemetry Node SDK with its auto-instrumentations: HTTP, Express, Fastify, Postgres, MySQL, Redis, gRPC and more.

## Your words, and what only you know

One file names what Vigie already sees, by your own classes and routes. Nothing changes in the app:

```ts
// vigie.ts
import { vigie } from '@vigiejs/sdk'
import { OrdersController } from './orders/orders.controller.js'
import { SendInvoice } from './billing/send-invoice.processor.js'

export const order = vigie.entity('order', { label: 'Orders' })
vigie.route([OrdersController, 'pay'], { owner: 'Checkout', within: '800ms' })
vigie.job(SendInvoice, { owner: 'Billing', title: ({ payload }) => `Invoice of ${payload.orderId}` })
```

`npx @vigiejs/cli check` tries it on what your app really sent, and `apply` uses it. [Name what Vigie sees](https://vigie.chronicstone.dev/docs/reference/code) has the rest.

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
| `service` | `OTEL_SERVICE_NAME`, then `package.json` name | How the app appears in Vigie. |
| `environment` | `APP_ENV`, then `NODE_ENV` | `production`, `staging` or `development`. |
| `version` | `APP_VERSION`, then `package.json` version | Shown on each event, for "since which release". |
| `ignorePaths` | `['/health']` | Requests to skip. |
| `secretPaths` | `[]` | Path segments followed by a secret, such as `webhooks` for `/webhooks/:token`. Masked before anything leaves the app. |
| `secretQuery` | `[]` | Names of a query whose value is a secret, such as `code` for `/callback?code=…`. `token`, `password`, `signature` and the like always are. |
| `pretty` | on outside production | Print each event in the terminal too. |
| `definitions` | | `() => import('./vigie.js')`: what it names is sent, and your Vigie can call its `load` and its buttons. |
| `answers` | `VIGIE_ANSWERS` | The public key of the Vigie that may call them. Without it, the app answers nothing. |

Set `VIGIE_TRACES_OFF=1` to keep the events and turn tracing off.

## Requirements

NestJS 11 or 12 on Express or Fastify. Node 22.12 or later.

## License

MIT
