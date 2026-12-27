/** What an app has when it followed the documentation of OpenTelemetry. */
const { getNodeAutoInstrumentations } = require("@opentelemetry/auto-instrumentations-node");
const { OTLPTraceExporter } = require("@opentelemetry/exporter-trace-otlp-proto");
const { NodeSDK } = require("@opentelemetry/sdk-node");

process.env.OTEL_BSP_SCHEDULE_DELAY = "100";
new NodeSDK({ serviceName: "shop", traceExporter: new OTLPTraceExporter({ url: `${process.env.COLLECTOR}/v1/traces` }), instrumentations: [getNodeAutoInstrumentations()] }).start();
