/**
 * Traces and metrics, by OpenTelemetry, sent to Vigie.
 * Import it first in main.ts, before anything else loads:
 *
 * ```ts
 * import '@vigiejs/nestjs/register'
 * ```
 */
import { deepStacks, follow, followErrors, following, fromEnv, maskError, place, readOwnFiles, sendBeforeLeaving } from '@vigiejs/sdk/app'
import { resolveConfig } from './config.js'

const config = resolveConfig()
readOwnFiles()
deepStacks()

/** What Nest answers an error with: an exception of its own says it, and so does one of Express. */
const statusOf = (error: unknown) => {
  const { getStatus, statusCode } = error as { getStatus?: unknown; statusCode?: unknown }
  return typeof getStatus === 'function' ? Number(getStatus.call(error)) : statusCode
}

/** A malformed VIGIE_URL turns tracing off with a warning; it never stops the app from starting. */
function validUrl(url: string | undefined) {
  if (!url) return undefined
  if (URL.canParse(url)) return new URL(url).href.replace(/\/$/, '')
  console.warn(`[vigie] VIGIE_URL is not a valid URL (${url}): traces are off.`)
  return undefined
}
const url = validUrl(config.url)

if (url && !fromEnv().tracesOff) {
  sendBeforeLeaving(
    follow({
      url,
      key: config.key,
      resource: { 'service.name': config.service, 'deployment.environment.name': config.environment, 'service.version': config.version },
      by: '@vigiejs/nestjs',
      statusOf,
      processors: () => [followErrors({ statusOf, mask: maskError }), following()],
      // Express 5 would say each reader of a body as a step, five for every request. The module says the route.
      libraries: { router: { enabled: false } },
      // From 12 on, Nest imports it. It would say the readers of a body again, and the module says the route there too.
      onlyRequired: ['express'],
      // What `VigieModule.forRoot` says too, which is read after this file.
      isLeftOut: (path) => [...config.settled.ignore.paths, ...place().settled.ignore.paths].includes(path),
    }),
  )
}
