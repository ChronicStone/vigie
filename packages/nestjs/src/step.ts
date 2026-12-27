import { SpanStatusCode, type Attributes } from '@opentelemetry/api'
import { tracer } from './execution.js'

/** Runs this in a line of its own in the trace. */
export const inStep = <Result>(name: string, run: () => Result, attributes: Attributes = {}): Result =>
  tracer().startActiveSpan(name, { attributes }, (span) => {
    const failed = (error: unknown): never => {
      span.recordException(error instanceof Error ? error : String(error))
      span.setStatus({ code: SpanStatusCode.ERROR, message: error instanceof Error ? error.message : String(error) })
      span.end()
      throw error
    }
    try {
      const result = run()
      if (typeof (result as { then?: unknown } | undefined)?.then !== 'function') return (span.end(), result)
      return (result as unknown as Promise<unknown>).then((value) => (span.end(), value), failed) as Result
    } catch (error) {
      return failed(error)
    }
  })
