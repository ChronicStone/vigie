import { createLogger } from 'evlog'
import { connectApp, type Started } from '@vigiejs/sdk/app'
import type { VigieConfig } from './define_config.js'
import { executionStorage, getActiveTraceContext } from './execution.js'

let started: Started | undefined

/**
 * From here on, `checkout.paid.emit(…)` of `@vigiejs/sdk` leaves like the events of the requests: masked, printed and kept
 * with them, and with the request or the run it was said in. Nobody calls `vigie.start()` in an app that has this package.
 */
export function connectEvents({ service, url, key, version, environment }: VigieConfig) {
  started?.stop()
  started = connectApp({
    service,
    url: url || undefined,
    key: key || undefined,
    release: version,
    environment,
    current: () => executionStorage.getStore(),
    traced: getActiveTraceContext,
    emit(event, { level, durationMs }) {
      const log = createLogger(event)
      if (level) log.setLevel(level)
      // evlog times each event by itself, from its first line to its last: here that is nothing. A duration that was measured stays.
      log.emit(durationMs === undefined ? undefined : { _durationMs: durationMs })
    },
  })
}

/** What this process counted, and what it can say, before it ends. */
export const flushEvents = async () => started?.flush()
