/** Sentry, which brings an OpenTelemetry along. */
import * as Sentry from "@sentry/node";

const { host } = new URL(process.env.COLLECTOR);
Sentry.init({ dsn: `http://key@${host}/1`, tracesSampleRate: 1, enableOpenTelemetrySetup: process.env.SENTRY_OTEL === "1" });
