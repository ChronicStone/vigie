import { context, createContextKey, isSpanContextValid, trace, type Span } from '@opentelemetry/api'
import { createLogger, type AuditableLogger } from 'evlog'
import { createLoggerStorage } from 'evlog/toolkit/storage'
import { quietly } from '@vigiejs/sdk/app'

const { storage, useLogger } = createLoggerStorage(
  'execution context. Register the Vigie middleware, or wrap the work in runJob() or runWithEvent().',
  '@vigiejs/adonis:execution',
)

/** Where the HTTP instrumentation of OpenTelemetry leaves the span of the whole request. Each middleware has one of its own, over by the time the route is known. */
const REQUEST = createContextKey('OpenTelemetry SDK Context Key RPC_METADATA')
export const requestSpan = () => (context.active().getValue(REQUEST) as { span?: Span } | undefined)?.span ?? trace.getActiveSpan()

/** The event of the request or the job going on, or nothing: for code that a script or a test runs too, where `useLogger()` throws. */
export const getActiveLogger = (): AuditableLogger | undefined => storage.getStore() as AuditableLogger | undefined

/** The trace and span of the current OpenTelemetry span, so Vigie can join an event to its trace. */
export function getActiveTraceContext(): { traceId?: string; spanId?: string } {
  const spanContext = trace.getActiveSpan()?.spanContext()
  return spanContext && isSpanContextValid(spanContext) ? { traceId: spanContext.traceId, spanId: spanContext.spanId } : {}
}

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
