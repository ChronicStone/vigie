import { hostname } from 'node:os'
import { initLogger, type DrainContext, type WideEvent } from 'evlog'
import { createOTLPDrain, type OTLPConfig } from 'evlog/otlp'
import { createDrainPipeline, type PipelineDrainFn } from 'evlog/pipeline'
import { formatEventSummary, getRedactConfig, redactEvent, resolveRedactConfig } from 'evlog/toolkit'
import { briefly, hideValues, secretAddresses, sendInParts, unseen, writeBigints } from '@vigiejs/sdk/app'
import type { VigieConfig } from './define_config.js'
import { joined } from './runs.js'

let pipeline: PipelineDrainFn<DrainContext> | undefined
/** The app is leaving and Vigie did not answer: trying again would keep Node running for a quarter of a minute more. */
let gaveUp = false
/** How a batch is sent. evlog reads it again for each one, so the last ones can be given less time than the others. */
let sending: Partial<OTLPConfig> = {}
/** An open request keeps Node running, also once nobody waits for it: it ends before the wait does. */
const LAST_MS = 1_500
const unlessGaveUp = (drain: ReturnType<typeof createOTLPDrain>) => async (events: DrainContext[]) => {
  if (!gaveUp) await sendInParts(events, (part) => unseen(() => drain.raw(part)))
}

let unprinted: PipelineDrainFn<DrainContext> | undefined
let where: Pick<WideEvent, 'service' | 'environment'> = { service: '', environment: '' }
/** What is no line for a person, such as how a queue stands every minute: it goes to Vigie, and not to the console. */
export function sendUnprinted(fields: Record<string, unknown>) {
  const redact = getRedactConfig()
  const event = { ...where, timestamp: new Date().toISOString(), level: 'info', ...fields } as WideEvent
  unprinted?.({ event: (redact ? redactEvent(event, redact) : event) as WideEvent })
}

/** What an error says in a trace, masked as it is in an event. */
export function maskError(text: string) {
  const redact = getRedactConfig() ?? resolveRedactConfig(true)
  return redact ? (redactEvent({ error: { name: 'Error', message: text } }, redact) as { error: { message: string } }).error.message : text
}

/** The line a person reads in the log list: the app's own message, else "GET /users 200 in 12ms". */
function summary(event: WideEvent) {
  if (typeof event.message === 'string' && event.message.trim()) return event.message
  const task = event.task as { kind?: unknown } | undefined
  if (task && typeof task.kind === 'string') {
    const code = (event.taskOutcome as { code?: unknown } | undefined)?.code
    return `${task.kind} ${String(event.outcome ?? '')}${typeof code === 'string' ? ` (${code})` : ''}`.trim()
  }
  return formatEventSummary(event) || (typeof event.operation === 'string' ? event.operation : String(event.service ?? ''))
}

export function initVigie(config: VigieConfig) {
  const production = config.environment === 'production'
  const pretty = config.pretty ?? !production
  gaveUp = false
  const drain = config.url
    ? // Every second: by itself it waits for five, while someone looks at an empty page.
      // A Vigie that restarts or updates is away for a minute at most: 8 tries wait for it one and a half.
      (pipeline = createDrainPipeline<DrainContext>({ maxBufferSize: 5000, batch: { intervalMs: 1_000 }, retry: { maxAttempts: 8 } })(
        unlessGaveUp(createOTLPDrain((sending = {
          endpoint: `${config.url.replace(/\/$/, '')}/otlp`,
          recordShape: 'compact',
          semanticConventions: false,
          serviceName: config.service,
          ...(config.key ? { headers: { authorization: `Bearer ${config.key}` } } : {}),
          resourceAttributes: { 'host.name': hostname(), 'process.pid': process.pid, ...(config.version ? { 'service.version': config.version } : {}) },
        }))),
      ))
    : undefined
  secretAddresses({ paths: config.secretPaths, names: config.secretQuery })
  where = { service: config.service, environment: config.environment, ...(config.version ? { version: config.version } : {}) }
  unprinted = drain
  initLogger({
    env: where,
    minLevel: production ? 'info' : 'debug',
    pretty,
    // In production what goes to Vigie is not printed too: the host would keep every line a second time.
    silent: Boolean(drain) && !pretty,
    // Vigie masks secrets again at ingest. Masking here too means they never leave the app.
    redact: { paths: [], patterns: [], transform: (event: WideEvent) => (writeBigints(event), hideValues(event)) } as never,
    ...(drain ? { drain: (ctx: DrainContext) => void (joined(ctx.event) || drain({ ...ctx, event: { ...ctx.event, message: summary(ctx.event) } })) } : {}),
  })
}

/** Sends what is still buffered. Called when the app shuts down. */
export async function flushVigie(most?: number) {
  Object.assign(sending, { timeout: LAST_MS, retries: 0 })
  gaveUp = !(await briefly(pipeline?.flush(), most))
}
