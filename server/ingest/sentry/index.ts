import { type Sender } from "../door.ts";
import { BodyRefused } from "../body.ts";
import { accept, ingestStats, mustHaveRoomFor } from "../pipeline.ts";
import { asService } from "../resource.ts";
import { checkIn } from "./check-ins.ts";
import { convertItems } from "./convert.ts";
import { type EnvelopeItem, type Json, parseEnvelope } from "./envelope.ts";
import { resolveFrames } from "./frames.ts";

/**
 * Where the Sentry SDKs send. Their address is `https://<ingest key>@vigie.example.com/<service>/1`: they take the last
 * part as a project number, which Vigie does not use, and post to `/<service>/api/1/envelope/`. The service can be left out.
 */
const PATH = /^(?:\/([^/]+))?\/api\/\d+\/(envelope|store)\/?$/;
type SentryPath = { service?: string; one: "envelope" | "store" };
export function sentryPath(pathname: string): SentryPath | null {
  const found = PATH.exec(pathname);
  if (!found) return null;
  try {
    return { ...(found[1] && { service: decodeURIComponent(found[1]) }), one: found[2] as SentryPath["one"] };
  } catch {
    return null;
  }
}

/** In the query from a page, in X-Sentry-Auth from everything else. */
export const sentryKey = (request: Request) => new URL(request.url).searchParams.get("sentry_key") ?? /(?:^|[\s,])sentry_key=([^\s,]+)/i.exec(request.headers.get("x-sentry-auth") ?? "")?.[1] ?? "";

function read(one: SentryPath["one"], bytes: Uint8Array): { header: Json; items: EnvelopeItem[]; unreadable: number } | null {
  if (one === "envelope") return parseEnvelope(bytes);
  // One event as JSON, from SDKs that are years old.
  const event: unknown = JSON.parse(new TextDecoder().decode(bytes));
  if (!event || typeof event !== "object" || Array.isArray(event)) return null;
  const payload = event as Json;
  return { header: { event_id: payload.event_id }, items: [{ type: payload.type === "transaction" ? "transaction" : "event", payload }], unreadable: 0 };
}

export async function takeSentry({ origin, service, body }: Sender, path: SentryPath): Promise<Response> {
  const envelope = read(path.one, await body());
  if (!envelope) throw new BodyRefused(400, "This is not a Sentry envelope.");
  const { items } = envelope;
  const named = service ?? path.service;
  await resolveFrames(origin.project.id, items, origin.page ? "page" : "server");
  const rejected = { count: envelope.unreadable };
  const { resourceLogs, resourceSpans } = convertItems(items, named, rejected);
  ingestStats.rejected += rejected.count;
  if (resourceSpans.length && resourceLogs.length) mustHaveRoomFor("logs", 0, origin.page);
  if (resourceSpans.length) accept("traces", asService({ resourceSpans }, service), origin);
  if (resourceLogs.length) accept("logs", asService({ resourceLogs }, service), origin);
  // That a job ran is not for a page to say, also where no key gives it a name.
  if (!origin.page) for (const { type, payload } of items) if (type === "check_in") checkIn(payload, origin);
  return Response.json(typeof envelope.header.event_id === "string" ? { id: envelope.header.event_id } : {});
}
