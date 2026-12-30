/** What Vigie takes of OpenTelemetry, unmodified: `bun run build` puts it in `build/opentelemetry/base.cjs`, with `import-in-the-middle` alone beside it (see hook.ts). */
export { context, logs, metrics, propagation, trace } from "@opentelemetry/api";
export { InstrumentationBase } from "@opentelemetry/instrumentation";
export { OTLPLogExporter } from "@opentelemetry/exporter-logs-otlp-proto";
export { OTLPMetricExporter } from "@opentelemetry/exporter-metrics-otlp-proto";
export { envDetector, hostDetector, osDetector, processDetector, resourceFromAttributes } from "@opentelemetry/resources";
export { BatchLogRecordProcessor, LoggerProvider } from "@opentelemetry/sdk-logs";
export { MeterProvider, PeriodicExportingMetricReader } from "@opentelemetry/sdk-metrics";
export { NodeSDK } from "../../../node_modules/@opentelemetry/sdk-node/dist/sdk.mjs";
export { Hook as ImportHook } from "import-in-the-middle";
export { RequireInTheMiddleSingleton as Required } from "../../../node_modules/@opentelemetry/instrumentation/dist/platform/node/RequireInTheMiddleSingleton.mjs";
