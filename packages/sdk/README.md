# @vigiejs/sdk

[Vigie](https://vigie.chronicstone.dev) sees your requests, jobs, pages, queries and errors by itself. One file gives them the words your team uses, and says what should happen.

```sh
npx @vigiejs/cli init     # connects the app, whatever it is made with, and writes a first vigie.ts
```

```ts
// vigie.ts
import { job, route, vigie } from '@vigiejs/sdk'
import SendInvoice from '#jobs/send_invoice'

export const order = vigie.entity('order', { label: 'Orders' })

export const shipping = vigie.flow('shipping', {
  follow: order,
  steps: {
    paid: { on: route('orders.pay'), id: ({ params }) => params.id },
    invoiced: { on: SendInvoice, within: '5m' },
    shipped: { on: job('parcels.ship'), within: '2d' },
  },
})

vigie.job(SendInvoice, { owner: 'Billing', title: ({ payload }) => `Invoice of ${payload.orderId}` })
vigie.alert('orders-stuck', { on: shipping, where: { state: 'stuck' }, above: 0, by: 'step' })
```

Rename the job or the field of its payload, and this file stops compiling until it follows.

```sh
npx @vigiejs/cli check   # what it finds, on what your app really sent
npx @vigiejs/cli apply   # live at once, with a version to go back to
```

A server without a package of its own here, such as Express, Hono or Fastify, starts with one module more. It follows requests, queries and calls with OpenTelemetry:

```sh
node --import @vigiejs/sdk/register server.js
```

What only your code knows is one typed line, in a server, a worker or a page:

```ts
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

## License

MIT
