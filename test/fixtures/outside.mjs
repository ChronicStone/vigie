/** An app that is followed, in a process of its own: under Node, under Bun, and as one compiled file. Prints what its trace holds. */
import http from "node:http";
import https from "node:https";
import { syncBuiltinESMExports } from "node:module";
import { createServer } from "node:net";
import { context, metrics, propagation, trace } from "@opentelemetry/api";
import { getNodeAutoInstrumentations } from "@opentelemetry/auto-instrumentations-node";
import { InMemoryMetricExporter, PeriodicExportingMetricReader } from "@opentelemetry/sdk-metrics";
import { NodeSDK } from "@opentelemetry/sdk-node";
import * as pg from "pg";
import { measureProcess, patchGiven, quietOutside } from "../../sdk/outside.ts";

const spans = [];
const kept = { onStart() {}, onEnd: (span) => spans.push({ name: span.name, kind: span.kind, attributes: { ...span.attributes } }), async forceFlush() {}, async shutdown() {} };
const instrumentations = getNodeAutoInstrumentations({ "@opentelemetry/instrumentation-pg": { requireParentSpan: true, ignoreConnectSpans: true }, "@opentelemetry/instrumentation-net": { enabled: false }, "@opentelemetry/instrumentation-dns": { enabled: false } });
const exporter = new InMemoryMetricExporter(1);
new NodeSDK({ instrumentations, spanProcessors: [quietOutside((host) => host === "localhost"), kept], metricReaders: [new PeriodicExportingMetricReader({ exporter, exportIntervalMillis: 150, exportTimeoutMillis: 100 })], logRecordProcessors: [] }).start();
const patched = patchGiven(instrumentations, { http, https, pg });
syncBuiltinESMExports();
measureProcess(metrics.getMeter("test"), 4);

/** Enough of PostgreSQL to connect and to ask. */
const message = (type, body = Buffer.alloc(0)) => {
  const head = Buffer.alloc(5);
  head.write(type, 0);
  head.writeInt32BE(body.length + 4, 1);
  return Buffer.concat([head, body]);
};
const ready = message("Z", Buffer.from("I"));
const database = createServer((socket) => {
  let isOpen = false;
  socket.on("error", () => {});
  socket.on("data", () => {
    socket.write(isOpen ? Buffer.concat([message("1"), message("2"), message("n"), message("C", Buffer.from("SELECT 0\0")), ready]) : Buffer.concat([message("R", Buffer.alloc(4)), ready]));
    isOpen = true;
  });
});
const listening = (server) => new Promise((done) => server.listen(0, "127.0.0.1", () => done(server.address().port)));
const pool = new pg.default.Pool({ host: "127.0.0.1", port: await listening(database), user: "shop", database: "shop" });

const got = [];
const port = await listening(http.createServer(async (request, response) => {
  got.push(request.headers.traceparent ?? null);
  if (request.url.startsWith("/orders")) await pool.query("select 1 where $1 = 1", ["ann@shop.example"]);
  response.end("ok");
}));
const carried = {};
await trace.getTracer("test").startActiveSpan("work", async (span) => {
  await (await fetch(`http://127.0.0.1:${port}/orders/12?mail=ann@shop.example`)).text();
  const { get } = await import("node:http");
  for (const host of ["127.0.0.1", "localhost"]) await new Promise((done) => get({ host, port, path: "/items/12?token=t0ken", family: 4 }, (answer) => answer.resume().on("end", done)));
  propagation.inject(context.active(), carried);
  span.end();
});
await new Promise((done) => setTimeout(done, 500));
const measured = Object.fromEntries(exporter.getMetrics().flatMap(({ scopeMetrics }) => scopeMetrics).flatMap((scope) => scope.metrics).filter(({ descriptor }) => /^(?:process|db\.client\.connection)\./.test(descriptor.name)).map(({ descriptor, dataPoints }) => [descriptor.name, dataPoints.map(({ value, attributes }) => [attributes, value])]));
console.log(JSON.stringify({ patched: [...new Set(patched)].toSorted(), got, carried, spans, measured }));
process.exit(0);
