import { context, INVALID_SPAN_CONTEXT, SpanKind, trace, type Attributes, type Context, type Span } from '@opentelemetry/api'
import { createLogger, type AuditableLogger, type WideEvent } from 'evlog'
import { isOurs, quietly } from '@vigiejs/sdk/app'
import { getActiveTraceContext } from './execution.js'

/** One task that now waits in a queue. */
export type Recorded = { id: string; kind: string; queue?: string; key?: string; runAt?: Date; at: number }

/** Says on the request, or on the job, that it put these in a queue. So each one knows who asked for it, and since when it waits. */
export function sayRecorded(tasks: readonly Recorded[], /** Names the span when there is none to write on. */ from: string, within: Context = context.active()) {
  if (!tasks.length || !isOurs()) return
  const active = trace.getSpan(within)
  // Outside a request, or after it was answered, there is no span to write on.
  const span = active?.isRecording() ? active : trace.getTracer('@vigiejs/adonis').startSpan(from, { kind: SpanKind.PRODUCER, startTime: tasks[0]!.at }, within)
  for (const { id, kind, queue, key, runAt, at } of tasks) {
    span.addEvent('task.recorded', { 'task.id': id, 'task.kind': kind, ...(queue ? { 'task.queue': queue } : {}), ...(key ? { 'task.key': key } : {}), ...(runAt ? { 'task.runAt': runAt.toISOString() } : {}) }, at)
  }
  // It may be said a while after, once the task is known to exist.
  if (span !== active) span.end(tasks[0]!.at)
}

/** Said when the work begins: a worker that stops in the middle of it sends nothing more, and this is how one knows what it had in its hands. */
export const begins = ({ kind, id, run, attempt, key, worker }: { kind: string; id?: string; run?: number; attempt?: number; key?: string; worker?: string }) =>
  void quietly(() => id && createLogger({ operation: `task.${kind}`, action: 'task.started', message: `${kind} started`, task: { id, run, attempt, key }, ...(worker ? { workerId: worker } : {}), ...getActiveTraceContext() }).emit())

/** What a channel of Node lets a run stay inside of, until its first `await` gives the thread back. */
type Ends = { end: { subscribe: (leave: () => void) => void; unsubscribe: (leave: () => void) => unknown } }
/**
 * A worker has no span of its own. With one, the queries of a run are found from its page, and what it asks for knows where
 * it comes from. Everything the run does is inside it.
 */
export function enterSpan(channel: Ends, name: string, attributes: Attributes): { span: Span; within: Context } {
  const span = !isOurs() ? trace.wrapSpanContext(INVALID_SPAN_CONTEXT) : trace.getTracer('@vigiejs/adonis').startSpan(name, { kind: SpanKind.CONSUMER, root: true, attributes })
  const within = isOurs() ? trace.setSpan(context.active(), span) : context.active()
  const token = context.attach?.(within)
  // Heard last: whoever entered after us leaves before us, or the worker would stay inside this run.
  const left = () => (channel.end.unsubscribe(left), void quietly(() => token?.dispose()))
  if (token) channel.end.subscribe(left)
  return { span, within }
}

/** The events opened by Vigie itself. `runJob()` inside a job fills its event instead of sending a second one. */
export const automatic = new WeakSet<AuditableLogger>()

/** The runs going on here that have their event already, by the id of their task. */
export const open = new Map<string, AuditableLogger>()
/**
 * An app may have an event of its own for the same run, made before Vigie saw them by itself. Two would count one attempt
 * twice, so what it says is added to ours, and it is not sent.
 */
export function joined(event: WideEvent) {
  const { id, kind } = (event.task ?? {}) as { id?: unknown; kind?: unknown }
  const log = typeof id === 'string' && kind ? open.get(id) : undefined
  // Another worker may take back a task that this one still thinks it has.
  if (!log || (event.taskOutcome as { reclaimed?: boolean } | undefined)?.reclaimed) return false
  const { timestamp: _, level: _level, service: _service, environment: _environment, version: _version, traceId: _trace, spanId: _span, task: _task, taskOutcome: _type, outcome: _outcome, reason: _reason, duration: _duration, durationMs: _ms, workerId: _worker, message: _message, ...more } = event
  // What the outbox calls every run says nothing. A name that the handler gave does.
  if (more.operation === 'tasks.run') delete more.operation
  log.set(more)
  return true
}
