import { SpanStatusCode, type Attributes } from '@opentelemetry/api'
import { ending } from '@vigiejs/sdk/app'
import { tracer } from './execution.js'

/** Runs this in a line of its own in the trace. */
export const inStep = <Result>(name: string, run: () => Result, attributes: Attributes = {}): Result =>
  tracer().startActiveSpan(name, { attributes }, (span) => {
    const failed = (error: unknown) => {
      span.recordException(error instanceof Error ? error : String(error))
      span.setStatus({ code: SpanStatusCode.ERROR, message: error instanceof Error ? error.message : String(error) })
      span.end()
    }
    return ending(run, run, () => span.end(), failed)
  })
