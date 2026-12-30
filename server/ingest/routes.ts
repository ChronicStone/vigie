import { SENT } from "../../sdk/paths.ts";
import { ownNames } from "../lib/own-names.ts";
import { check } from "../contract/check.ts";
import { hear, MOST } from "../definitions/told.ts";
import { config } from "../config.ts";
import { authDb } from "../state/auth-db.ts";
import { AUTH_MIGRATIONS } from "../state/migrations/auth.ts";
import { isBehind } from "../state/migrations/run.ts";
import { BodyRefused, type From } from "./body.ts";
import { answering, asOtlp, forPage, letIn, NotLetIn, preflight } from "./door.ts";
import { takePing } from "./heartbeat.ts";
import { takeEvents } from "./json.ts";
import { senderOf } from "./key.ts";
import { accept, TOTALS_OF_A_PAGE } from "./pipeline.ts";
import { decodeProtobuf, type Signal } from "./proto.ts";
import { asService } from "./resource.ts";
import { sentryKey, sentryPath, takeSentry } from "./sentry/index.ts";

const PATHS: Record<string, Signal> = ownNames({ [SENT.traces]: "traces", [SENT.logs]: "logs", [SENT.metrics]: "metrics" });

function keyFrom(request: Request, url: URL) {
  const header = request.headers.get("authorization") ?? "";
  // navigator.sendBeacon cannot set a header.
  return (header.toLowerCase().startsWith("bearer ") ? header.slice(7) : header).trim() || (url.searchParams.get("key") ?? "");
}

/** Whom a request is of, before Vigie has started. The keys of a server that is being upgraded are not there yet: then whoever sends is believed for now, and the key is read again with what came. */
export function fromWhom(request: Request): From {
  const url = new URL(request.url);
  const { pathname } = url;
  const isSent = Object.values<string>(SENT).includes(pathname.replace(/^\/otlp(?=\/)/, "")) || sentryPath(pathname) !== null;
  if (!isSent) return "stranger";
  if (!config.ingest.requireKey) return request.headers.has("origin") ? "page" : "server";
  try {
    if (isBehind(authDb, AUTH_MIGRATIONS)) return "server";
    const sender = senderOf(sentryKey(request) || keyFrom(request, url));
    return sender ? (sender.browser ? "page" : "server") : "stranger";
  } catch {
    return "server";
  }
}

/** What an app declares is text that people wrote. */
const MOST_TOLD = 8 * 1024 * 1024;
/** What a process can say, told once when it starts. Only a server tells it: anybody can read the key of a page. */
async function takeDefinitions(request: Request, url: URL) {
  const { origin, names, body } = letIn(request, keyFrom(request, url), MOST_TOLD);
  if (names.service || request.headers.has("origin")) throw new NotLetIn(403, "A page declares nothing: everyone can read its key. Its events are declared by the server that shares their file.");
  const told = check.told(JSON.parse(new TextDecoder().decode(await body())));
  if (!told.ok) throw new BodyRefused(422, told.problems.slice(0, 5).map(({ at, says }) => `${at}: ${says}`).join("\n"));
  const left = hear(origin.project.id, told.value);
  return Response.json(left ? { leftOut: left, says: `${MOST.toLocaleString("en-US")} definitions are kept for a project. These were left out: is an id part of a name, or a text very long?` } : {});
}

/** OTLP over HTTP, as JSON or protobuf. */
async function takeOtlp(request: Request, url: URL, signal: Signal) {
  const { origin, names, body } = letIn(request, keyFrom(request, url));
  const bytes = await body();
  const protobuf = (request.headers.get("content-type") ?? "").includes("protobuf");
  const refused = accept(signal, asService(protobuf ? decodeProtobuf(signal, bytes) : JSON.parse(new TextDecoder().decode(bytes)), names), origin, bytes.length);
  const partialSuccess = refused ? { rejectedDataPoints: String(refused), errorMessage: TOTALS_OF_A_PAGE } : {};
  // Only a page is ever told this, and those that send protobuf read no answer.
  return protobuf ? new Response(new Uint8Array(0), { headers: { "content-type": "application/x-protobuf" } }) : Response.json({ partialSuccess });
}

/**
 * Everything apps send, on the ingest port and on the address of Vigie itself: OTLP, plain JSON events, what the Sentry
 * SDKs send, and the pings of jobs. Null when the path is none of them. Behind one domain, `/otlp` can come first.
 */
export async function handleIngest(request: Request): Promise<Response | null> {
  const url = new URL(request.url);
  const pathname = url.pathname.startsWith("/otlp/") ? url.pathname.slice("/otlp".length) : url.pathname;
  if (pathname.startsWith("/hb/")) return takePing(pathname);
  const signal = PATHS[pathname];
  const sentry = signal ? null : sentryPath(pathname);
  if (!signal && !sentry && pathname !== SENT.events && pathname !== SENT.definitions) return null;
  if (request.method === "OPTIONS") return preflight();
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: { allow: "POST, OPTIONS" } });
  const plain = (message: string, status: number) => Response.json({ error: message }, { status });
  const run = signal
    ? answering(asOtlp, () => takeOtlp(request, url, signal))
    : sentry
      ? answering((message, status) => Response.json({ detail: message }, { status }), () => takeSentry(letIn(request, sentryKey(request) || keyFrom(request, url)), sentry))
      : pathname === SENT.definitions ? answering(plain, () => takeDefinitions(request, url)) : answering(plain, () => takeEvents(letIn(request, keyFrom(request, url)), Number(url.searchParams.get("sent"))));
  return forPage(request, await run);
}
