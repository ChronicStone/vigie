import { context, createContextKey, INVALID_SPAN_CONTEXT, isSpanContextValid, trace, type Span, type Tracer } from '@opentelemetry/api'
import { createLogger, type AuditableLogger } from 'evlog'
import { createLoggerStorage } from 'evlog/toolkit/storage'
import { isOurs, quietly } from '@vigiejs/sdk/app'

const { storage, useLogger } = createLoggerStorage(
  'execution context. Import VigieModule.forRoot(), or wrap the work in runJob() or runWithEvent().',
  '@vigiejs/nestjs:execution',
)

/** Where the HTTP instrumentation of OpenTelemetry leaves the span of the whole request. Each middleware has one of its own, over by the time the route is known. */
const REQUEST = createContextKey('OpenTelemetry SDK Context Key RPC_METADATA')
export const requestSpan = () => (context.active().getValue(REQUEST) as { span?: Span } | undefined)?.span ?? trace.getActiveSpan()

/** The spans of Vigie, for a trace that goes to Vigie. In a trace of somebody else there is nothing of ours: neither one more, nor one around what is theirs. */
export const tracer = (): Tracer => (isOurs() ? trace.getTracer('@vigiejs/nestjs') : NONE)
const none = trace.wrapSpanContext(INVALID_SPAN_CONTEXT)
const NONE = { startSpan: () => none, startActiveSpan: (...given: unknown[]) => (given.at(-1) as (span: Span) => unknown)(none) } as unknown as Tracer

/** The trace and span of the current OpenTelemetry span, so Vigie can join an event to its trace. */
export function getActiveTraceContext(): { traceId?: string; spanId?: string } {
  const spanContext = trace.getActiveSpan()?.spanContext()
  return spanContext && isSpanContextValid(spanContext) ? { traceId: spanContext.traceId, spanId: spanContext.spanId } : {}
}

/** What Vigie asks for itself, or a loop that finds nothing, is nobody's work: it leaves no trace. */
export const unseen = <T>(run: () => T) => context.with(context.active().setValue(createContextKey('OpenTelemetry SDK Context Key SUPPRESS_TRACING'), true), run)

/** One event around any piece of work outside a request: a script, a cron, a queue job. */
export async function runWithEvent<Result>(event: Record<string, unknown>, execute: (logger: AuditableLogger) => Result | Promise<Result>) {
  const logger = createLogger({ ...event, ...getActiveTraceContext() })
  const started = performance.now()
  return storage.run(logger, async () => {
    try {
      return await execute(logger)
    } catch (error) {
      quietly(() => logger.error(error instanceof Error ? error : new Error(String(error))))
      throw error
    } finally {
      quietly(() => {
        if (typeof logger.getContext().durationMs !== 'number') logger.set({ durationMs: Math.round(performance.now() - started) })
        logger.emit()
      })
    }
  })
}

export { storage as executionStorage, useLogger }
export type { AuditableLogger }
