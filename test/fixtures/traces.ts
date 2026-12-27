/** A stand-in for Vigie: what an app really sends to `/otlp/v1/traces` and `/otlp/v1/logs`, read as Vigie reads it. */
import { gunzipSync } from "node:zlib";
import { decodeProtobuf } from "../../server/ingest/proto.ts";

type Attributes = Record<string, string>;
export type Sent = { name: string; kind: number; attributes: Attributes; errors: Attributes[]; status: { code?: number; message?: string } };
type Listed = { key: string; value: Record<string, unknown> }[];

const read = (list: Listed = []): Attributes => Object.fromEntries(list.map(({ key, value }) => [key, String(Object.values(value ?? {})[0])]));

export function standIn() {
  const spans: Sent[] = [];
  let logs = "";
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const raw = new Uint8Array(await request.arrayBuffer());
      const body = request.headers.get("content-encoding") === "gzip" ? new Uint8Array(gunzipSync(raw)) : raw;
      const { pathname } = new URL(request.url);
      if (pathname.endsWith("/v1/logs")) logs += new TextDecoder().decode(body);
      if (pathname.endsWith("/v1/traces"))
        for (const { scopeSpans } of (request.headers.get("content-type") === "application/json" ? JSON.parse(new TextDecoder().decode(body)) : decodeProtobuf("traces", body)).resourceSpans)
          for (const scope of scopeSpans)
            for (const { name, kind, attributes, events = [], status = {} } of scope.spans) spans.push({ name, kind, attributes: read(attributes), errors: events.map((event: { attributes?: Listed }) => read(event.attributes)), status });
      return Response.json({});
    },
  });
  /** Waits for as many spans as this says yes to. */
  async function until(isIt: (span: Sent) => boolean, many = 1) {
    for (let i = 0; i < 200 && spans.filter(isIt).length < many; i++) await Bun.sleep(25);
    return spans.filter(isIt);
  }
  return { url: `http://127.0.0.1:${server.port}`, spans, until, logs: () => logs, stop: () => server.stop(true) };
}
