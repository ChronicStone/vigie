import type { HttpContext } from '@adonisjs/core/http'
import { aboutPackage, type Before, fromEnv, type RelayRules, settle, type Settled, type VigieOptions } from '@vigiejs/sdk/app'

/** The options of every app that Vigie follows, and what only an Adonis app has. */
export type VigieConfig = VigieOptions &
  Before & {
    /** The same as `release`. */
    version?: string
    /** The key that `vigie apply` prints. With it, this app answers your Vigie, and no other. Without it, never. Defaults to `VIGIE_ANSWERS`. */
    answers?: string
    /**
     * What people may do here from your Vigie, beside the buttons of your definitions. Nothing unless you say so, and it needs
     * `answers`. In Vigie it takes the right to act on jobs, and a reason that is kept.
     */
    allow?: {
      /** Turn the switches of adonis-outbox on and off. */
      switches?: boolean
      /** Queue a job of adonis-outbox again, cancel it, ignore its failure, or run it now. */
      jobs?: boolean
    }
    /** Who asks, by an id, when your app has a sign-in of its own: `(ctx) => ctx.session.get('userId')`. Known already with `@adonisjs/auth`. */
    user?: (ctx: HttpContext) => string | undefined
    /** For a Vigie that the pages of this app, or its CI, cannot reach: they send here, and it is passed on. */
    relay?: RelayRules & {
      /** Where pages send, which is the `url` of the page: `/vigie`. */
      path: string
      /** Where a CI says its releases, with a `vd_` key of its own: `/vigie-releases`. Another address, and nothing without it. */
      releases?: string
    }
    /** Also print each event in the terminal. Defaults to true outside production, unless the app has evlog, which prints its own. Without a `url`, each one is printed as a line of JSON, so nothing is lost. */
    pretty?: boolean
  }

/** What the config does not say is read from the environment: `VIGIE_KEY`, `VIGIE_SERVICE`, `VIGIE_ENVIRONMENT`, `VIGIE_RELEASE`, `VIGIE_ANSWERS`. */
export function defineConfig(config: Omit<VigieConfig, 'service'> & { service?: string }): VigieConfig {
  const said = fromEnv()
  return {
    ...config,
    // A `url` that is there and says nothing sends nothing, as in tests.
    url: 'url' in config ? config.url : said.url,
    key: config.key ?? said.key,
    service: config.service ?? said.service ?? aboutPackage().name ?? 'app',
    environment: config.environment ?? said.environment,
    release: config.release ?? config.version ?? said.release,
    answers: config.answers ?? said.answers,
  }
}

/** With what was left out, and under one name each. */
export const settled = (config: VigieConfig): Settled & { service: string; environment: string; release?: string } => ({
  ...settle(config),
  service: config.service,
  environment: config.environment ?? fromEnv().environment ?? 'development',
  release: config.release ?? config.version ?? fromEnv().release,
})
