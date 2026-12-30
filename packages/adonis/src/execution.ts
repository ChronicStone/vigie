import { context, createContextKey, trace, type Span } from '@opentelemetry/api'
import { executing, type Executing, hostOf } from '@vigiejs/sdk/app'

const all = executing('Register the Vigie middleware')
export const executionStorage: Executing['storage'] = all.storage
/** @deprecated Until 3.0. Write with the logger of your app, or say it with `set` of a `vigie.context`. */
export const useLogger: Executing['useLogger'] = all.useLogger
/** @deprecated Until 3.0. Write with the logger of your app, or say it with `set` of a `vigie.context`, which works everywhere. */
export const getActiveLogger: Executing['getActiveLogger'] = all.getActiveLogger
/** @deprecated Until 3.0. Use `vigie.run(name, work)`, and the logger of your app in it. */
export const runWithEvent: Executing['runWithEvent'] = all.runWithEvent
/** Everything here that is followed is said through the contract of adapters. An outbox names no queue. */
export const host = hostOf({ name: '@vigiejs/adonis', version: 1 }, { queued: (queue) => (queue ? `${queue} dispatch` : 'outbox.record') })

/** Where the HTTP instrumentation of OpenTelemetry leaves the span of the whole request. Each middleware has one of its own, over by the time the route is known. */
const REQUEST = createContextKey('OpenTelemetry SDK Context Key RPC_METADATA')
export const requestSpan = () => (context.active().getValue(REQUEST) as { span?: Span } | undefined)?.span ?? trace.getActiveSpan()

export { type AppLog, getActiveTraceContext, note } from '@vigiejs/sdk/app'
