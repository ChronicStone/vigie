import { type Log, openOwn, run as runOf } from '@vigiejs/sdk/app'
import { type AppLog, getActiveLogger } from './execution.js'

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
export type JobTools = {
  /** @deprecated Until 3.0. Write with the logger of your app, or say it with `set` of a `vigie.context`. */
  log: AppLog
  skip: (code: string, why?: string) => void
  retry: (code: string, why?: string) => void
}

/**
 * Wraps one try of a job in an event, which Jobs shows.
 * Throwing marks it failed. Call `skip(reason)` or `retry(reason)` to say so instead.
 *
 * ```ts
 * await runJob({ kind: 'emails.send', id: job.id, attempt: job.attempts }, async ({ skip }) => {
 *   if (user.unsubscribed) return skip('UNSUBSCRIBED')
 *   await mailer.send(...)
 * })
 * ```
 */
export async function runJob<Result>(
  info: RunInfo,
  run: (tools: JobTools) => Result | Promise<Result>,
) {
  const { kind, id, key, attempt, queue, waitMs, integration } = info
  return runOf(kind, { id, queue, attempt, about: key }, async (said) => {
    const log = (getActiveLogger() as Log | undefined) ?? openOwn({})
    const more = { ...(waitMs === undefined ? {} : { waitMs }), ...(integration ? { integration } : {}) }
    if (Object.keys(more).length) log.set({ task: more })
    const mark = (say: (code: string) => void) => (code: string, why?: string) => {
      say(code)
      if (why) log.set({ taskOutcome: { reason: why } })
    }
    return run({ log: log as unknown as AppLog, skip: mark(said.skip), retry: mark(said.retry) })
  })
}
