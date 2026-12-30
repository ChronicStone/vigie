<p><picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: light)" srcset=".github/readme/cover-phone-light.svg">
  <source media="(max-width: 600px)" srcset=".github/readme/cover-phone.svg">
  <source media="(prefers-color-scheme: light)" srcset=".github/readme/cover-light.svg">
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/cover.svg">
  <img src=".github/cover.png" alt="Vigie. Logs, traces, jobs and web analytics. OpenTelemetry native, on your server. Works with ClickHouse, AdonisJS, NestJS, Next.js and anything built with Vite." width="100%">
</picture></p>

[![CI](https://github.com/ChronicStone/vigie/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/ChronicStone/vigie/actions/workflows/ci.yml) [![npm](https://img.shields.io/npm/v/%40vigiejs%2Fcli?label=npm&color=0a72ef)](https://www.npmjs.com/package/@vigiejs/cli) [![MIT](https://img.shields.io/badge/licence-MIT-0a72ef)](LICENSE)

[Introduction](https://vigie.chronicstone.dev/docs/start/introduction) · [Quickstart](https://vigie.chronicstone.dev/docs/start/quickstart) · [Upgrade from version 1](https://vigie.chronicstone.dev/docs/self-host/upgrade) · [Changes](CHANGELOG.md)

## Try it

[Try the demo](https://vigie.chronicstone.dev/docs/start/demo) with a day of orders from a fictional shop. If you already use Vigie locally, [keep the demo apart](https://vigie.chronicstone.dev/docs/start/demo#keep-the-demo-apart).

```sh
npx @vigiejs/cli --seed
```

Use Node.js 22 with npm or [Bun](https://bun.sh) 1.5. Open the local address the CLI prints.

<p><picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: light)" srcset="site/public/screens/process-phone-light.webp">
  <source media="(max-width: 600px)" srcset="site/public/screens/process-phone.webp">
  <source media="(prefers-color-scheme: light)" srcset="site/public/screens/process-whole-light.webp">
  <img src="site/public/screens/process-whole.webp" alt="One flow in Vigie: the orders at each step, and those that are stuck" width="100%">
</picture></p>

## See where an order stopped

<p><picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: light)" srcset=".github/readme/trace-phone-light.svg">
  <source media="(max-width: 600px)" srcset=".github/readme/trace-phone.svg">
  <source media="(prefers-color-scheme: light)" srcset=".github/readme/trace-light.svg">
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/trace.svg">
  <img src=".github/readme/trace.png" alt="The trace of one order: the click, the request, the database, Stripe, the queue and the receipt. The last job, print-label, never began and is 47 minutes late." width="100%">
</picture></p>

When the next job never starts, no error says so. Tell Vigie the steps, and it shows which orders wait, where, and since when.

```ts
import { job, route, defineEntity, defineFlow } from "@vigiejs/sdk";

export const order = defineEntity("order", { label: "Orders" });

export const shipping = defineFlow("shipping", {
  follow: order,
  steps: {
    paid: { on: route("orders.pay"), id: ({ params }) => params.id },
    receipt: { on: job("send-receipt"), within: "5m" },
    label: { on: job("print-label"), within: "10m" },
  },
});
```

`npx @vigiejs/cli check` tries it on what your app really sent. `npx @vigiejs/cli deploy` puts it to use from your CI. [Flows, events and alerts](https://vigie.chronicstone.dev/docs/reference/code).

Around it:

- **Traces and logs** on one line, from the button to the query
- **Jobs and queues**: every try, what is stuck and what it blocks
- **Issues** grouped by cause, with the release that brought them
- **Web analytics** without a cookie, down to the click that failed
- **Alerts** to Slack, Discord, e-mail or a webhook, and a status page
- **Your agents** over [MCP](https://vigie.chronicstone.dev/docs/agents/mcp): they read, and ask before they change

## How it fits together

<p><picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: light)" srcset=".github/readme/architecture-phone-light.svg">
  <source media="(max-width: 600px)" srcset=".github/readme/architecture-phone.svg">
  <source media="(prefers-color-scheme: light)" srcset=".github/readme/architecture-light.svg">
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/architecture.svg">
  <img src=".github/readme/architecture.png" alt="React, Vue, Svelte, Next.js, AdonisJS, NestJS, Python and OpenTelemetry send over OTLP to Vigie. It checks the key, masks secrets and writes in batches to ClickHouse. Dashboards, alerts, agents and a status page read from it." width="100%">
</picture></p>

Secrets are [masked before they are stored](https://vigie.chronicstone.dev/docs/self-host/privacy). Nothing leaves your server until you say so. [More on the parts](https://vigie.chronicstone.dev/docs/start/how-it-works).

## Connect your app

```sh
npx @vigiejs/cli init
```

- **Full stack**: [Nuxt](https://vigie.chronicstone.dev/docs/start/nuxt), [Next.js](https://vigie.chronicstone.dev/docs/start/nextjs), [SvelteKit, TanStack Start and SolidStart](https://vigie.chronicstone.dev/docs/start/full-stack)
- **Backend**: [AdonisJS](https://vigie.chronicstone.dev/docs/start/adonis), [NestJS](https://vigie.chronicstone.dev/docs/start/nestjs), [Hono](https://vigie.chronicstone.dev/docs/start/hono), [Elysia](https://vigie.chronicstone.dev/docs/start/elysia), or [anything on Node.js and Bun](https://vigie.chronicstone.dev/docs/start/node)
- **Frontend**: [any Vite app](https://vigie.chronicstone.dev/docs/start/frontend), whatever its framework
- **The rest**: [Python](https://vigie.chronicstone.dev/docs/reference/python), [Go](https://vigie.chronicstone.dev/docs/reference/go) and [others](https://vigie.chronicstone.dev/docs/start/opentelemetry#other-languages) with OpenTelemetry, or a [Sentry SDK](https://vigie.chronicstone.dev/docs/start/beside#keep-a-sentry-sdk) with another address

OpenTelemetry, Sentry or Datadog in your app already? [They keep what they get](https://vigie.chronicstone.dev/docs/start/beside).

## Put it on a server

```sh
git clone https://github.com/ChronicStone/vigie.git && cd vigie
deploy/install.sh --domain vigie.example.com
```

Linux and Docker. The smallest machine, 1 GB of memory and one processor, [holds 10 million events a month](https://vigie.chronicstone.dev/docs/self-host/storage#small-servers). `deploy/update.sh` [updates it](https://vigie.chronicstone.dev/docs/self-host/update), and goes back by itself if the new version does not answer. [Backups, limits](https://vigie.chronicstone.dev/docs/self-host/deploy).

## Not for you if

- you don't want to run a server: there is no hosted version
- it must survive the loss of a machine: it is one process, without a replica
- you need session replay, profiling or mobile crash reports
- you need a company behind it: one person maintains Vigie

## Work on it

```sh
bun install
export VIGIE_DATA_DIR=$(mktemp -d)   # leaves your own Vigie alone
bun run dev -- --seed                # with hot reload
bun run verify                       # types, lint, unit tests
```

The packages are in [`packages/`](packages), the site and its documentation in [`site/`](site). `bun scripts/readme.ts` draws the pictures above.

[MIT](LICENSE). [Notices](THIRD_PARTY_NOTICES.md) for the work of others that Vigie includes.
