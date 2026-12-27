/**
 * Traces and metrics, from the standard OpenTelemetry Node SDK, sent to Vigie.
 * Import it first in main.ts, before anything else loads:
 *
 * ```ts
 * import '@vigiejs/nestjs/register'
 * ```
 */
import { metrics, trace, type ProxyTracerProvider } from '@opentelemetry/api'
import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node'
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-proto'
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-proto'
import { resourceFromAttributes } from '@opentelemetry/resources'
import { MeterProvider, PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics'
import { NodeSDK } from '@opentelemetry/sdk-node'
import { BatchSpanProcessor, type SpanProcessor } from '@opentelemetry/sdk-trace'
import { resolveConfig } from './config.js'
import { batchOptions, BESIDE, deepStacks, exportInParts, followErrors, giveWay, hideInSpan, type Instrumentation, isFollowed, isOurs, lettingThrough, readOwnFiles, secretAddresses, stacksInOwnFiles, stopFollowing } from '@vigiejs/sdk/app'
import { connections, sendBeforeLeaving } from './leaving.js'
import { maskError } from './logger.js'

const config = resolveConfig()
secretAddresses({ paths: config.secretPaths, names: config.secretQuery })
readOwnFiles()
deepStacks()

/** An error in a trace says the files of the app too. It is read as the batch leaves, and not while a request runs. */
function saysOwnFiles(exporter: OTLPTraceExporter) {
  const send = exporter.export.bind(exporter)
  exporter.export = (spans, done) => {
    for (const span of spans) {
      for (const { attributes } of span.events) stacksInOwnFiles(attributes)
      hideInSpan(span)
    }
    send(spans, done)
  }
  return exporter
}

/** What Nest answers an error with: an exception of its own says it, and so does one of Express. */
const statusOf = (error: unknown) => {
  const { getStatus, statusCode } = error as { getStatus?: unknown; statusCode?: unknown }
  return typeof getStatus === 'function' ? Number(getStatus.call(error)) : statusCode
}

/** A malformed VIGIE_URL turns tracing off with a warning; it never stops the app from starting. */
function validUrl(url: string | undefined) {
  if (!url) return null
  try {
    return new URL(url)
  } catch {
    console.warn(`[vigie] VIGIE_URL is not a valid URL (${url}): traces are off.`)
    return null
  }
}
const vigieUrl = validUrl(config.url)

if (vigieUrl && !process.env.VIGIE_TRACES_OFF) {
  const base = `${vigieUrl.href.replace(/\/$/, '')}/otlp`
  const headers = config.key ? { authorization: `Bearer ${config.key}` } : undefined
  const vigieOrigin = vigieUrl.origin
  const usual = vigieUrl.protocol === 'https:' ? 443 : 80
  const { open: httpAgentOptions, cut } = connections()
  // Every second, as all that we send. By itself it waits for five, while someone looks at an empty page.
  process.env.OTEL_BSP_SCHEDULE_DELAY ??= '1000'
  const resource = resourceFromAttributes({
    'service.name': config.service,
    'deployment.environment.name': config.environment,
    ...(config.version ? { 'service.version': config.version } : {}),
  })
  const metricReaders = [new PeriodicExportingMetricReader({ exporter: new OTLPMetricExporter({ url: `${base}/v1/metrics`, headers, httpAgentOptions }), exportIntervalMillis: 30_000 })]
  const followed = isFollowed()
  const chosen = process.env.OTEL_NODE_ENABLED_INSTRUMENTATIONS
  // Beside another one, what follows requests is not even made: some of it looks at what is loaded already.
  if (followed) process.env.OTEL_NODE_ENABLED_INSTRUMENTATIONS = 'runtime-node'
  const instrumentations = getNodeAutoInstrumentations({
    // Noisy and rarely useful: every file read would be a span.
    '@opentelemetry/instrumentation-fs': { enabled: false },
    // Each connection of a pool would be a trace of its own. The query or the call that waits for one says how long it took.
    '@opentelemetry/instrumentation-net': { enabled: false },
    '@opentelemetry/instrumentation-dns': { enabled: false },
    // Express 5 would say each reader of a body as a step, five for every request. The module says the route.
    '@opentelemetry/instrumentation-router': { enabled: false },
    // Without this, every batch the app sends to Vigie would be a span of its own.
    '@opentelemetry/instrumentation-undici': { ignoreRequestHook: (request: { origin: string }) => request.origin === vigieOrigin },
    '@opentelemetry/instrumentation-http': {
      ignoreOutgoingRequestHook: ({ hostname, host, port }: { hostname?: string | null; host?: string | null; port?: string | number | null }) => (hostname ?? host) === vigieUrl.hostname && Number(port || usual) === Number(vigieUrl.port || usual),
      ignoreIncomingRequestHook: (request: { url?: string }) => (config.ignorePaths ?? []).includes((request.url ?? '').split('?')[0]),
    },
  }) as unknown as Instrumentation[]
  lettingThrough(instrumentations, () => !isOurs())
  let leave: () => Promise<unknown>
  if (followed) {
    if (chosen === undefined) delete process.env.OTEL_NODE_ENABLED_INSTRUMENTATIONS
    else process.env.OTEL_NODE_ENABLED_INSTRUMENTATIONS = chosen
    console.warn(`[vigie] ${BESIDE}`)
    const meters = new MeterProvider({ resource, readers: metricReaders })
    stopFollowing(instrumentations, { metrics: meters })
    leave = () => meters.shutdown()
  } else {
    const exporter = saysOwnFiles(exportInParts(new OTLPTraceExporter({ url: `${base}/v1/traces`, headers, httpAgentOptions })))
    const errors: SpanProcessor = { ...followErrors({ statusOf, mask: maskError }), forceFlush: async () => {}, shutdown: async () => {} }
    const spanProcessors = [errors, new BatchSpanProcessor({ exporter, ...batchOptions() })]
    const sdk = new NodeSDK({ resource, spanProcessors, metricReaders, instrumentations: [instrumentations as never] })
    sdk.start()
    leave = () => sdk.shutdown()
    const ours = metrics.getMeterProvider()
    const provider = (trace.getTracerProvider() as ProxyTracerProvider).getDelegate() as unknown as { shutdown?(): Promise<void> }
    giveWay(() => {
      console.warn(`[vigie] ${BESIDE}`)
      stopFollowing(instrumentations, { metrics: ours })
      void provider.shutdown?.().catch(() => {})
    })
  }
  sendBeforeLeaving(leave, cut)
}
