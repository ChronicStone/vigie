# @vigiejs/web

What people see of your web app, in [Vigie](https://github.com/ChronicStone/vigie), self-hosted telemetry you run yourself. One line, and nothing to call in your code.

```sh
npm install @vigiejs/web
```

```ts
// vite.config.ts for React
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { vigie } from '@vigiejs/web/vite'
export default defineConfig({ plugins: [react(), vigie({ texts: false })] })
```

```ts
// nuxt.config.ts
export default defineNuxtConfig({ modules: ['@vigiejs/web/nuxt'], vigie: { texts: false } })
```

```ts
// next.config.ts
import { withVigie } from '@vigiejs/web/next'
export default withVigie({}, { texts: false })
```

`texts: false` keeps the text of your buttons in the page: `data-vigie="Pay"` names one. Without it, that text is sent, without digits and e-mails.

Then `VIGIE_URL` and `VIGIE_BROWSER_KEY` where you build, `VIGIE_KEY` where your server runs, and `VIGIE_DEPLOY_TOKEN` in your CI for stacks that show your files.

You get page views by route, vitals with the element responsible, errors, calls in one trace with the click before them and the server behind them, clicks that do nothing, files that are gone after a deploy, and what the server did to make each page. What people type or choose, the values in an address, bodies and cookies are never sent, and nothing is stored in the browser.

For a payment followed by a job, see [Nuxt with BullMQ](https://vigie.chronicstone.dev/docs/start/nuxt), [Next.js with Inngest](https://vigie.chronicstone.dev/docs/start/nextjs) or [TanStack Start](https://vigie.chronicstone.dev/docs/start/tanstack-start). If browsers cannot reach Vigie, [send through your app](https://vigie.chronicstone.dev/docs/start/relay).

Everything else, from consent to what each framework says itself: [Connect a frontend](https://vigie.chronicstone.dev/docs/start/frontend).
