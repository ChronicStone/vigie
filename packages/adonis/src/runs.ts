import type { Log } from '@vigiejs/sdk/app'

/** The runs going on here that have their event already, by the id of their task. */
export const open = new Map<string, Log>()
/** The run that this one is another event of. */
function joins(event: Record<string, unknown>) {
  const { id, kind } = (event.task ?? {}) as { id?: unknown; kind?: unknown }
  // Another worker may take back a task that this one still thinks it has.
  if (typeof id !== 'string' || !kind || (event.taskOutcome as { reclaimed?: boolean } | undefined)?.reclaimed) return undefined
  return open.get(id)
}
/**
 * An app may have an event of its own for the same run, made before Vigie saw them by itself. Two would count one attempt
 * twice, so what it says is added to ours, and it is not sent.
 */
export function joined(event: Record<string, unknown>) {
  const log = joins(event)
  if (!log) return false
  const { timestamp: _, level: _level, service: _service, environment: _environment, version: _version, traceId: _trace, spanId: _span, task: _task, taskOutcome: _type, outcome: _outcome, reason: _reason, duration: _duration, durationMs: _ms, workerId: _worker, message: _message, ...more } = event
  // What the outbox calls every run says nothing. A name that the handler gave does.
  if (more.operation === 'tasks.run') delete more.operation
  // The app's own words for a beat that was missed would hide ours, and can hold a query.
  if (log.getContext().heartbeat) delete more.heartbeat
  log.set(more)
  return true
}
