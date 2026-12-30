# @vigiejs/sdk

[Vigie](https://vigie.chronicstone.dev) sees your requests, jobs, pages, queries and errors by itself. One file gives them the words your team uses, and says what should happen.

```sh
npx @vigiejs/cli init     # connect supported apps and write vigie.ts
```

```ts
// vigie.ts
import { job, route, defineAlert, defineEntity, defineFlow, defineJob } from '@vigiejs/sdk'
import SendInvoice from '#jobs/send_invoice'

export const order = defineEntity('order', { label: 'Orders' })

export const shipping = defineFlow('shipping', {
  follow: order,
  steps: {
    paid: { on: route('orders.pay'), id: ({ params }) => params.id },
    invoiced: { on: SendInvoice, within: '5m' },
    shipped: { on: job('parcels.ship'), within: '2d' },
  },
})

defineJob(SendInvoice, { owner: 'Billing', title: ({ payload }) => `Invoice of ${payload.orderId}` })
defineAlert('orders-stuck', { on: shipping, where: { state: 'stuck' }, above: 0, by: 'step' })
```

Use `define…` to describe something once. Use `vigie.…` in the app when the work happens. For example, `defineJob` gives the invoice job a title and `vigie.run` records each run.

To show the bank’s reply and the amount in Logs, add a [log renderer](https://vigie.chronicstone.dev/docs/guides/log-renderers). Run `vigie types` to check the field names against the last seven days of logs.

```sh
npx @vigiejs/cli check --against   # what it finds, on what your app really sent
npx @vigiejs/cli apply   # live at once, with a version to go back to
```

A server without a package of its own here, such as Express, Hono or Fastify, loads the SDK first. It follows requests, queries and calls:

```sh
npm install @vigiejs/sdk
node --import @vigiejs/sdk/register server.js
```

What only your code knows is one typed line, in a server, a worker or a page:

```ts
import { choice, event, text, vigie } from '@vigiejs/sdk'

export const bank = vigie.events('bank', {
  /** The bank answered. It says no with a 200, and only its body tells. */
  answered: event({ orderId: text(), result: choice(['accepted', 'refused']) }),
})

bank.answered.emit({ orderId, result })
```

It works with Zod, Valibot and ArkType, or with its own small fields. A page pays 3 kB.

- [Start](https://vigie.chronicstone.dev/docs/reference/code)
- [Events](https://vigie.chronicstone.dev/docs/reference/events)
- [Coming from version 1](https://vigie.chronicstone.dev/docs/self-host/migrate-definitions): `defineAlert` and the others still work

## Workers and providers

The preload reads what your app prints on Node.js and Bun, including console output. No logger is required. For a silent logger, pass [vigie.drain](https://vigie.chronicstone.dev/docs/start/loggers#when-nothing-is-printed) to its transport or drain. Keep your logger and set `follow: { logs: false }` if you already forward its lines. List public services you control in `own` so they receive the trace.

For [BullMQ](https://vigie.chronicstone.dev/docs/start/workers#bullmq), pass `vigieBullMQ()` from `@vigiejs/sdk/bullmq` to the queue and worker. Observe the worker before starting it. NestJS handles this itself.

For a queue of your own, save `vigie.carrier()` with the order and pass it back as `from`. Wrap each try with `vigie.run("parcels.ship", { id, from }, ship)`. For an untraced carrier client, use [vigie.call](https://vigie.chronicstone.dev/docs/start/providers). In a test, `using telemetry = vigie.test()` captures requests, runs, calls, events and your logger’s lines without a Vigie URL.

## License

MIT
