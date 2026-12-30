/** A stand-in for Vigie: what an app really sends to `/otlp/v1/traces` and `/otlp/v1/logs`, read as Vigie reads it. */
import { gunzipSync } from "node:zlib";
import { decodeProtobuf } from "../../server/ingest/proto.ts";

type Attributes = Record<string, string>;
export type Sent = { name: string; kind: number; /** How long it was, in milliseconds. */ ms: number; attributes: Attributes; errors: Attributes[]; status: { code?: number; message?: string } };
export type Line = { traceId?: unknown; timeUnixNano?: unknown; severityText?: string; body?: { stringValue?: string }; attributes?: Listed };
/** What an app on Node.js is measured by, without a line of its own. */
export const MEASURED = {
  process: ["process.cpu.time", "process.memory.usage"],
  loop: ["nodejs.eventloop.utilization", "nodejs.eventloop.delay.p99"],
  heap: ["v8js.memory.heap.used"],
  requests: ["http.server.request.duration"],
  calls: ["http.client.request.duration"],
  queries: ["db.client.operation.duration"],
};
type Listed = { key: string; value: Record<string, unknown> }[];

const read = (list: Listed = []): Attributes => Object.fromEntries(list.map(({ key, value }) => [key, String(Object.values(value ?? {})[0])]));

export function standIn({ answersIn = 0 } = {}) {
  const spans: Sent[] = [];
  const lines: Line[] = [];
  /** What the app says with `@vigiejs/sdk`. */
  const events: Record<string, unknown>[] = [];
  /** What was measured, each with one of its last values. */
  const metrics = new Map<string, number>();
  /** Whose the lines are, once for each time some left. */
  const apps: Attributes[] = [];
  let logs = "";
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const raw = new Uint8Array(await request.arrayBuffer());
      const body = request.headers.get("content-encoding") === "gzip" ? new Uint8Array(gunzipSync(raw)) : raw;
      const { pathname } = new URL(request.url);
      if (pathname === "/v1/events") {
        const text = new TextDecoder().decode(body);
        events.push(...(text.startsWith("[") ? JSON.parse(text) : text.split("\n").map((line) => JSON.parse(line))));
      }
      if (pathname.endsWith("/v1/logs")) {
        logs += new TextDecoder().decode(body);
        const { resourceLogs } = request.headers.get("content-type") === "application/json" ? JSON.parse(new TextDecoder().decode(body)) : decodeProtobuf("logs", body);
        for (const { resource, scopeLogs } of resourceLogs) {
          apps.push(read(resource?.attributes));
          for (const { logRecords } of scopeLogs) lines.push(...logRecords);
        }
      }
      if (pathname.endsWith("/v1/metrics") && pathname !== "/v1/metrics")
        for (const { scopeMetrics } of (request.headers.get("content-type") === "application/json" ? JSON.parse(new TextDecoder().decode(body)) : decodeProtobuf("metrics", body)).resourceMetrics)
          for (const { name, ...how } of scopeMetrics.flatMap((scope: { metrics: object[] }) => scope.metrics)) {
            const point = Object.values(how as Record<string, { dataPoints?: Record<string, unknown>[] }>).find((kind) => kind?.dataPoints)?.dataPoints?.at(-1);
            if (point) metrics.set(name, Number(point.asDouble ?? point.asInt ?? point.sum));
          }
      if (pathname.endsWith("/v1/traces"))
        for (const { scopeSpans } of (request.headers.get("content-type") === "application/json" ? JSON.parse(new TextDecoder().decode(body)) : decodeProtobuf("traces", body)).resourceSpans)
          for (const scope of scopeSpans)
            for (const { name, kind, startTimeUnixNano: from, endTimeUnixNano: to, attributes, events = [], status = {} } of scope.spans) spans.push({ name, kind, ms: Number(BigInt(String(to)) - BigInt(String(from))) / 1e6, attributes: read(attributes), errors: events.map((event: { attributes?: Listed }) => read(event.attributes)), status });
      if (answersIn) await Bun.sleep(answersIn);
      return Response.json({});
    },
  });
  /** Waits for as many spans as this says yes to. */
  async function until(isIt: (span: Sent) => boolean, many = 1) {
    for (let i = 0; i < 200 && spans.filter(isIt).length < many; i++) await Bun.sleep(25);
    return spans.filter(isIt);
  }
  /** Waits for the line with this in its attributes. */
  async function line(key: string, value: string) {
    const find = () => lines.find(({ attributes }) => read(attributes)[key] === value);
    for (let i = 0; i < 200 && !find(); i++) await Bun.sleep(25);
    return find();
  }
  return { url: `http://127.0.0.1:${server.port}`, spans, lines, events, metrics, apps, until, line, read, logs: () => logs, stop: () => server.stop(true) };
}
