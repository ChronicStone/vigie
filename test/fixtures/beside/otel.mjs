/** The same for an app of modules, which are followed through a hook. */
import { register } from "node:module";
import { getNodeAutoInstrumentations } from "@opentelemetry/auto-instrumentations-node";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-proto";
import { NodeSDK } from "@opentelemetry/sdk-node";

register("@opentelemetry/instrumentation/hook.mjs", import.meta.url);
process.env.OTEL_BSP_SCHEDULE_DELAY = "100";
new NodeSDK({ serviceName: "shop", traceExporter: new OTLPTraceExporter({ url: `${process.env.COLLECTOR}/v1/traces` }), instrumentations: [getNodeAutoInstrumentations()] }).start();
