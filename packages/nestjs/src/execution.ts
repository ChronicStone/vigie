import { context, createContextKey, INVALID_SPAN_CONTEXT, trace, type Span, type Tracer } from '@opentelemetry/api'
import { executing, type Executing, hostOf, isOurs } from '@vigiejs/sdk/app'

const all = executing('Import VigieModule.forRoot()')
export const executionStorage: Executing['storage'] = all.storage
/** @deprecated Until 3.0. Write with the logger of your app, or say it with `set` of a `vigie.context`. */
export const useLogger: Executing['useLogger'] = all.useLogger
/** @deprecated Until 3.0. Write with the logger of your app, or say it with `set` of a `vigie.context`, which works everywhere. */
export const getActiveLogger: Executing['getActiveLogger'] = all.getActiveLogger
/** @deprecated Until 3.0. Use `vigie.run(name, work)`, and the logger of your app in it. */
export const runWithEvent: Executing['runWithEvent'] = all.runWithEvent
/** Everything here that is followed is said through the contract of adapters. An outbox names no queue. */
export const host = hostOf({ name: '@vigiejs/nestjs', version: 1 }, { queued: (queue) => `${queue ?? 'outbox'} add`, joins: true })

/** Where the HTTP instrumentation of OpenTelemetry leaves the span of the whole request. Each middleware has one of its own, over by the time the route is known. */
const REQUEST = createContextKey('OpenTelemetry SDK Context Key RPC_METADATA')
export const requestSpan = () => (context.active().getValue(REQUEST) as { span?: Span } | undefined)?.span ?? trace.getActiveSpan()

/** The spans of Vigie, for a trace that goes to Vigie. In a trace of somebody else there is nothing of ours: neither one more, nor one around what is theirs. */
export const tracer = (): Tracer => (isOurs() ? trace.getTracer('@vigiejs/nestjs') : NONE)
const none = trace.wrapSpanContext(INVALID_SPAN_CONTEXT)
const NONE = { startSpan: () => none, startActiveSpan: (...given: unknown[]) => (given.at(-1) as (span: Span) => unknown)(none) } as unknown as Tracer

/** What Vigie asks for itself, or a loop that finds nothing, is nobody's work: it leaves no trace. */
export const unseen = <T>(run: () => T) => context.with(context.active().setValue(createContextKey('OpenTelemetry SDK Context Key SUPPRESS_TRACING'), true), run)

export { type AppLog, getActiveTraceContext } from '@vigiejs/sdk/app'
