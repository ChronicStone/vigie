/**
 * What `otel.ts` begins with, before anything else of the app is loaded:
 *
 * ```ts
 * import { start } from '@vigiejs/adonis/start'
 *
 * await start(() => import('#config/vigie'))
 * ```
 *
 * The requests, the queries and the calls of the app are followed from then on, and `config/vigie.ts` says all there is to
 * say. It is the same under Node.js, under Bun and in a compiled binary.
 */
import { randomUUID } from 'node:crypto'
import { begin, BESIDE, follow, fromEnv, isFollowed } from '@vigiejs/sdk/app'
import { settled, type VigieConfig } from './define_config.js'
import { endsWith } from './leaving.js'
import { followQueries } from './queries.js'
import { isQuiet } from './quiet.js'
import { relayPaths } from './relay.js'
import { statusOf } from './status.js'

type Read = VigieConfig | (() => Promise<{ default: VigieConfig }>)
const OFF = { enabled: false }
/** A step for each statement of the work that asks, and none for a connection. Not two: what is built on pg says it again. */
const QUERIES = { requireParentSpan: true, ignoreConnectSpans: true }

/** What passes through the app on its way to Vigie is none of its requests. */
/** Asked for each request, so what the settings say is read once. */
function leftOutOf(config: VigieConfig) {
  const { paths } = settled(config).ignore
  const passing = relayPaths(config)
  return (path: string) => paths.includes(path) || passing.some((start) => path.startsWith(start))
}

export async function start(read: Read): Promise<void> {
  if (process.env.OTEL_SDK_DISABLED?.toLowerCase() === 'true') return
  if (isFollowed()) return console.warn(`[vigie] ${BESIDE}`)
  const config = typeof read === 'function' ? (await read()).default : read
  // After the config, which reads the `.env` of the app.
  if (!config.url || !URL.canParse(config.url) || fromEnv().tracesOff) return
  const { service, environment, release } = settled(config)
  const { pg } = config.follow ?? {}
  const isLeftOut = leftOutOf(config)
  const { shutdown } = follow({
    url: new URL(config.url).href.replace(/\/$/, ''),
    key: config.key,
    resource: { 'service.name': service, 'service.version': release ?? process.env.APP_VERSION ?? '0.0.0', 'deployment.environment.name': environment },
    instance: process.env.HOSTNAME || randomUUID(),
    by: '@vigiejs/adonis',
    statusOf,
    processors: () => [followQueries()],
    libraries: {
      // Lucid says its queries through knex. What the app gives is followed by its driver.
      pg: pg ? { enabled: true, ...QUERIES } : OFF,
      mysql: OFF,
      mysql2: OFF,
      // A worker asks its database for work every second.
      knex: pg ? OFF : { requireParentSpan: true },
      'socket.io': OFF,
    },
    isLeftOut: (path, method) => isQuiet(path, method) || isLeftOut(path),
  })
  endsWith(shutdown)
  begin(config)
}
