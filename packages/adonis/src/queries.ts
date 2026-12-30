import { followErrors, following, isOver, type Log, maskError, notes, quietly, readOnce } from '@vigiejs/sdk/app'
import { executionStorage } from './execution.js'
import { statusOf } from './status.js'

/** What this needs of a span of OpenTelemetry, whichever version the app has. */
type Told = { attributes: Record<string, unknown>; duration: [number, number] }
type Tally = { queries: number; durationMs: number; times: Map<string, number>; most: string }

const LONGEST = 160
const TRANSACTION = /^(?:begin|commit|rollback|savepoint|release|start transaction)\b/i
const isDatabase = ({ attributes }: Told) => {
  const system = attributes['db.system.name'] ?? attributes['db.system']
  return typeof system === 'string' && system !== 'redis'
}
const onOneLine = readOnce((text) => text.replace(/\s+/g, ' ').trim())
const statementOf = ({ attributes }: Told) => {
  const text = attributes['db.query.text'] ?? attributes['db.statement']
  return typeof text === 'string' ? onOneLine(text) : ''
}

/**
 * `start` has it. For an app of 2.3, in `spanProcessors` of config/otel.ts. Each request and each run then says how many queries it made, how long they took
 * and the one it repeated most, which is how a query in a loop shows. Before a step leaves the app, it also takes out what
 * a refusal said to its caller, also in what the app logs, the values in the errors of a database, and the secrets in the addresses.
 */
export function followQueries() {
  const asked = notes<object, Log>('asked')
  const tallies = notes<Log, Tally>('tally')
  const errors = followErrors({ statusOf, mask: maskError, logs: true })
  const calls = following()

  function count(span: Told, log: Log) {
    const statement = statementOf(span)
    if (!statement) return
    const tally = tallies.get(log) ?? { queries: 0, durationMs: 0, times: new Map<string, number>(), most: '' }
    tallies.set(log, tally)
    tally.queries += 1
    tally.durationMs += span.duration[0] * 1000 + span.duration[1] / 1e6
    if (!TRANSACTION.test(statement)) {
      const times = (tally.times.get(statement) ?? 0) + 1
      tally.times.set(statement, times)
      if (times > (tally.times.get(tally.most) ?? 0)) tally.most = statement
    }
    const repeated = tally.times.get(tally.most) ?? 0
    log.set({ db: { queries: tally.queries, durationMs: Math.round(tally.durationMs), repeatedQueries: repeated, ...(repeated > 1 ? { repeatedStatement: tally.most.slice(0, LONGEST) } : {}) } })
  }

  return {
    /** A driver may answer outside of what asked, so whose query it is, is noted as it begins. */
    onStart(span: object, around?: object) {
      errors.onStart(span, around)
      calls.onStart(span, around)
      const log = isDatabase(span as Told) ? (executionStorage.getStore() as Log | undefined) : undefined
      if (log) asked.set(span, log)
    },
    onEnd(span: object) {
      errors.onEnd(span)
      calls.onEnd(span)
      quietly(() => {
        const log = asked.get(span)
        // One that the app left behind it ends after the event of its request has left.
        if (log && !isOver(log)) count(span as Told, log)
      })
    },
    forceFlush: errors.forceFlush,
    shutdown: errors.shutdown,
  }
}
