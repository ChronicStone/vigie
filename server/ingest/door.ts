import { nowAsked } from "../access/asking.ts";
import { config } from "../config.ts";
import { alsoCounts, type BrowserKey, isOnThisMachine, mayComeFrom, MOST_FROM_A_PAGE, waitBefore } from "./browser.ts";
import { isApart } from "./apart.ts";
import { type Names } from "./resource.ts";
import { BodyRefused, MOST_BYTES, MOST_KEPT_BYTES, readBody } from "./body.ts";
import { senderOf } from "./key.ts";
import { HERE, type Origin } from "./origin.ts";
import { refused } from "./refusals.ts";
import { Backpressure, ingestStats, mustHaveRoom } from "./pipeline.ts";
import { askedFor } from "../state/tokens.ts";
import { MaskingUnknown } from "../state/redaction.ts";

/** Someone who may send. A page speaks under the names of its key. */
export type Sender = { origin: Origin; names: Names; body: () => Promise<Uint8Array<ArrayBuffer>> };

export class NotLetIn extends Error {
  constructor(
    readonly status: 401 | 403 | 429,
    message: string,
    readonly wait = 0,
  ) {
    super(message);
  }
}

function fromPage(key: string, browser: BrowserKey, site: string | null) {
  if (!site) throw new NotLetIn(403, "This key is for pages. A server needs a key of its own.");
  if (!mayComeFrom(site, browser.origins)) throw new NotLetIn(403, `This key does not take what ${site.slice(0, 200)} sends. Add this site to the key, in Settings.`);
  const wait = waitBefore(key, browser, nowAsked()?.ip ?? null);
  if (wait) throw new NotLetIn(429, `This is over the limit of the key, ${browser.perMinute} requests a minute.`, wait);
}

export function letIn(request: Request, key: string, /** Of a server. */ mostSent = isApart() ? MOST_KEPT_BYTES : MOST_BYTES): Sender {
  mustHaveRoom();
  const site = request.headers.get("origin");
  const body = (most?: number) => () => readBody(request, most, "server");
  if (!config.ingest.requireKey) {
    // Any site someone opens could otherwise write in the Vigie of their machine.
    if (site && !isOnThisMachine(site)) throw new NotLetIn(403, "A local Vigie only takes what pages of this machine send.");
    return { origin: site ? { ...HERE, page: true } : HERE, names: {}, body: body(mostSent) };
  }
  const sender = senderOf(key);
  if (!sender) {
    refused(key);
    throw new NotLetIn(401, "Invalid ingest key");
  }
  if (sender.browser) {
    fromPage(sender.id, sender.browser, site);
    // What anyone can send leaves room for what the servers say.
    mustHaveRoom(true);
    const { id, browser } = sender;
    const ofPage = async () => {
      const bytes = await readBody(request, MOST_FROM_A_PAGE, "page");
      alsoCounts(id, browser, nowAsked()?.ip ?? null, bytes.byteLength);
      return bytes;
    };
    return { origin: { ...sender.origin, page: true }, names: { service: browser.service || "page", services: browser.services, other: (said, given) => askedFor(id, said, given) }, body: ofPage };
  }
  if (site) throw new NotLetIn(403, "This key is for servers, and everyone can read what a page holds. Create a key for a browser app, in Settings.");
  return { origin: sender.origin, names: {}, body: body(mostSent) };
}

/** What a refusal looks like to each kind of sender. OTLP names it by a gRPC code. */
type Say = (message: string, status: number, code: number) => Response;
export const asOtlp: Say = (message, status, code) => Response.json({ code, message }, { status });

export async function answering(say: Say, run: () => Promise<Response>): Promise<Response> {
  const later = (response: Response, seconds: number) => {
    response.headers.set("retry-after", String(seconds));
    return response;
  };
  try {
    return await run();
  } catch (error) {
    if (error instanceof Backpressure) return later(say("Queue full", 429, 8), 5);
    // Not the sender's fault, so it keeps the batch and tries again. Settings shows why.
    if (error instanceof MaskingUnknown) {
      ingestStats.lastError = error.message;
      return later(say(error.message, 503, 14), 30);
    }
    // What Vigie's own files or the machine refused is not in the payload, and a sender never sends a 400 again.
    if (error instanceof Error && "errno" in error) {
      ingestStats.lastError = error.message;
      console.error(`Could not take what an app sent: ${error.message}`);
      return later(say("Vigie cannot write to its own folder for now.", 503, 14), 5);
    }
    ingestStats.rejected++;
    if (error instanceof NotLetIn) return error.wait ? later(say(error.message, error.status, 8), error.wait) : say(error.message, error.status, error.status === 401 ? 16 : 7);
    if (error instanceof BodyRefused) return error.status === 429 ? later(say(error.message, 429, 8), 2) : say(error.message, error.status, 3);
    return say(`Could not read this payload: ${String(error).slice(0, 200)}`, 400, 3);
  }
}

const ASKED_HEADERS = "content-type, content-encoding, authorization, x-sentry-auth, sentry-trace, baggage";
/** A page asks this before it sends, without its key. It gives nothing away: the key is checked when it sends. */
export const preflight = () => new Response(null, { status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-methods": "POST", "access-control-allow-headers": ASKED_HEADERS, "access-control-max-age": "86400" } });

/** Lets the page read the answer, a refusal too, so its console says what to fix. */
export function forPage(request: Request, response: Response) {
  if (!request.headers.has("origin")) return response;
  response.headers.set("access-control-allow-origin", "*");
  response.headers.set("access-control-expose-headers", "retry-after, x-sentry-rate-limits");
  return response;
}
