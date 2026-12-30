/** Stands where Vigie would, and keeps all that an app sends, whole: what Vigie reads of it today is less than what leaves. */
import { gunzipSync } from "node:zlib";
import { type Signal } from "../../server/ingest/proto.ts";
import { referenceDecode } from "../support/otlp.ts";

type Row = Record<string, unknown>;
export type Kept = { traces: Row[]; logs: Row[]; metrics: Row[]; /** `/v1/events`, `/v1/metrics` and `/v1/definitions`, which the SDK says itself. */ said: { path: string; body: unknown }[]; /** As it came, for a server of another version. */ sent: { signal: Signal | "events"; isText: boolean; bytes: Uint8Array }[] };

export function startReceiver() {
  const kept: Kept = { traces: [], logs: [], metrics: [], said: [], sent: [] };
  let last = Date.now();
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const raw = new Uint8Array(await request.arrayBuffer());
      const bytes = request.headers.get("content-encoding") === "gzip" ? new Uint8Array(gunzipSync(raw)) : raw;
      const { pathname } = new URL(request.url);
      last = Date.now();
      const signal = /^\/otlp\/v1\/(traces|logs|metrics)$/.exec(pathname)?.[1] as Signal | undefined;
      const isText = request.headers.get("content-type")?.includes("json") || !signal;
      const body = isText ? JSON.parse(new TextDecoder().decode(bytes) || "null") : referenceDecode(signal, bytes);
      if (signal || pathname === "/v1/events") kept.sent.push({ signal: signal ?? "events", isText, bytes });
      if (signal) kept[signal].push(body as Row);
      else kept.said.push({ path: pathname, body });
      return Response.json({});
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}`,
    port: server.port!,
    kept,
    /** Until nothing more has come for a while. */
    async quiet(ms = 2_500, most = 20_000) {
      last = Date.now();
      const end = Date.now() + most;
      while (Date.now() - last < ms && Date.now() < end) await Bun.sleep(100);
    },
    stop: () => server.stop(true),
  };
}

/** The carrier that a shop calls. */
export function startCarrier() {
  const heard: { path: string; traceparent?: string; baggage?: string }[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      const { pathname } = new URL(request.url);
      heard.push({ path: pathname, traceparent: request.headers.get("traceparent") ?? undefined, baggage: request.headers.get("baggage") ?? undefined });
      if (pathname === "/refused") return Response.json({ why: "no" }, { status: 422 });
      if (pathname === "/broken") return new Response("broken", { status: 503 });
      return Response.json({ label: pathname });
    },
  });
  return { url: `http://127.0.0.1:${server.port}`, port: server.port!, heard, stop: () => server.stop(true) };
}
