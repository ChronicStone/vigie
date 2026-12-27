import type { AuditableLogger } from 'evlog'
import { executionStorage, runWithEvent } from './execution.js'
import { automatic, begins } from './runs.js'

export type RunInfo = {
  /** What the job is called, dotted: `emails.send`, `invoices.sync`. One row per name in Jobs. */
  kind: string
  /** This run's id, stable across retries, so Vigie can show every try of one run. */
  id?: string
  /** What this run is about: `order:o_7781`. For a job of a queue that Vigie knows, it is read from the payload. */
  key?: string
  /** 1 for the first try. */
  attempt?: number
  /** The queue it came from. */
  queue?: string
  /** How long it waited in the queue before starting, in milliseconds. */
  waitMs?: number
  /** The provider it talks to, such as `stripe`, for Services. */
  integration?: string
}

export type RunOutcome = 'succeeded' | 'failed' | 'skipped' | 'retry'

const errorCode = (error: unknown) => {
  if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string') return error.code
  return error instanceof Error ? error.name : 'Error'
}

/**
 * Wraps one try of a job in an event, which Jobs shows.
 * Throwing marks it failed. Call `skip(reason)` or `retry(reason)` to say so instead.
 *
 * ```ts
 * await runJob({ kind: 'emails.send', id: job.id, attempt: job.attempts }, async ({ log, skip }) => {
 *   if (user.unsubscribed) return skip('UNSUBSCRIBED')
 *   log.set({ email: { template: 'welcome' } })
 *   await mailer.send(...)
 * })
 * ```
 */
export function runJob<Result>(
  info: RunInfo,
  run: (tools: { log: AuditableLogger; skip: (code: string, why?: string) => void; retry: (code: string, why?: string) => void }) => Result | Promise<Result>,
) {
  const event: Record<string, unknown> = {
    operation: info.kind,
    task: { kind: info.kind, id: info.id, key: info.key, attempt: info.attempt, queue: info.queue, waitMs: info.waitMs, integration: info.integration },
  }
  const current = executionStorage.getStore()
  const execute = async (log: AuditableLogger) => {
    let outcome: RunOutcome = 'succeeded'
    const mark = (next: RunOutcome) => (code: string, why?: string) => {
      outcome = next
      log.set({ taskOutcome: { type: next.toUpperCase(), code, ...(why ? { reason: why } : {}) } })
    }
    try {
      const result = await run({ log, skip: mark('skipped'), retry: mark('retry') })
      log.set({ outcome })
      return result
    } catch (error) {
      log.set({ outcome: 'failed', reason: errorCode(error), taskOutcome: { type: 'FAILED', code: errorCode(error) } })
      throw error
    }
  }
  // A job of @adonisjs/queue and a task of adonis-outbox already have their event: this says more about the same run.
  if (!current || !automatic.has(current)) {
    begins(info)
    return runWithEvent(event, execute)
  }
  automatic.delete(current)
  const { kind, key, integration } = info
  current.set({ operation: kind, task: { kind, ...(key ? { key } : {}), ...(integration ? { integration } : {}) } })
  return execute(current)
}
