import { nowAsked } from "../access/asking.ts";
import { visitorAt } from "../lib/address.ts";
import { ownNames } from "../lib/own-names.ts";
import { brotliDecompressSync, gunzipSync, inflateSync } from "node:zlib";

/** A body that is refused, with what to tell the sender. */
export class BodyRefused extends Error {
  constructor(
    readonly status: 400 | 408 | 413 | 415 | 422 | 429,
    message: string,
  ) {
    super(message);
  }
}

/** Of one request, unpacked: a few KB of gzip can hold gigabytes. What our own packages send is cut well under it. */
export const MOST_BYTES = 16 * 1024 * 1024;
/** What a start took, and answered for, before it could be unpacked. It is read once, and one at a time. */
export const MOST_KEPT_BYTES = 64 * 1024 * 1024;

const OPEN: Record<string, (bytes: Uint8Array, limit: { maxOutputLength: number }) => Uint8Array> = ownNames({
  gzip: gunzipSync,
  "x-gzip": gunzipSync,
  deflate: inflateSync,
  br: brotliDecompressSync,
});

/**
 * Who sends. Everybody reads the key of a page, and somebody nobody knows needs none. What is on its way in is in memory
 * before it is read, and a sender can stop halfway: each kind has its own share, so that one never takes that of a server.
 */
export type From = "server" | "page" | "stranger";
const MB = 1024 * 1024;
const SHARES: Record<From, { /** Bytes on their way in at once. */ most: number; /** Of these, from one address. */ each: number; /** In ms: a page and a form send a little, at once. */ within: number }> = {
  server: { most: 64 * MB, each: 64 * MB, within: 120_000 },
  page: { most: 16 * MB, each: 4 * MB, within: 20_000 },
  stranger: { most: 16 * MB, each: 2 * MB, within: 20_000 },
};
const onTheirWay = new Map<string, number>();
const add = (name: string, bytes: number) => {
  const now = (onTheirWay.get(name) ?? 0) + bytes;
  if (now > 0) onTheirWay.set(name, now);
  else onTheirWay.delete(name);
  return now;
};
export const bytesOnTheirWay = (from: From) => onTheirWay.get(from) ?? 0;

/** Refused as soon as it is known to be too large, before it fills the memory. */
async function received(request: Request, most: number, tooLarge: () => BodyRefused, from: From) {
  if (Number(request.headers.get("content-length")) > most) throw tooLarge();
  if (!request.body) return new Uint8Array(0);
  const share = SHARES[from];
  const ofOne = `${from} ${visitorAt(nowAsked()?.ip ?? null)}`;
  const { promise: tooSlow, reject } = Promise.withResolvers<never>();
  tooSlow.catch(() => {});
  const timer = setTimeout(() => reject(new BodyRefused(408, "This took too long to arrive. Send it again.")), share.within);
  const parts: Uint8Array[] = [];
  let size = 0;
  const reader = (request.body as ReadableStream<Uint8Array>).getReader();
  try {
    for (;;) {
      const { done, value } = await Promise.race([reader.read(), tooSlow]);
      if (done) return new Uint8Array(Buffer.concat(parts));
      size += value.byteLength;
      const [all, one] = [add(from, value.byteLength), add(ofOne, value.byteLength)];
      if (size > most) throw tooLarge();
      if (all > share.most || one > share.each) throw new BodyRefused(429, "Too much is on its way at once. Send it again in a moment.");
      parts.push(value);
    }
  } catch (error) {
    // Nothing more of it is kept.
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    clearTimeout(timer);
    add(from, -size);
    add(ofOne, -size);
  }
}

/** What somebody sends before Vigie knows who they are: a form, an answer of the company they sign in with. */
const FROM_A_STRANGER = 256 * 1024;
/** Of someone who signed in, to the pages. */
const FROM_SOMEONE = 8 * MB;
/** What a program says of itself is kept, whoever sent it. */
const OF_AN_AGENT = 16 * 1024;
/** The same request with its body in hand, for whatever reads it next without a limit. */
export async function fromStranger(request: Request): Promise<Request> {
  if (!request.body) return request;
  const most = new URL(request.url).pathname.endsWith("/oauth2/register") ? OF_AN_AGENT : FROM_A_STRANGER;
  const body = await received(request, most, () => new BodyRefused(413, `This is over ${most / 1024} KB.`), "stranger");
  return new Request(request.url, { method: request.method, headers: request.headers, body, signal: request.signal });
}

export async function fromSomeone(request: Request): Promise<Request> {
  // The runtime holds a sender to the length it gives. Without one it is counted here.
  if (!request.body || Number(request.headers.get("content-length") ?? Number.NaN) <= FROM_SOMEONE) return request;
  const body = await received(request, FROM_SOMEONE, () => new BodyRefused(413, `This is over ${FROM_SOMEONE / MB} MB.`), "server");
  return new Request(request.url, { method: request.method, headers: request.headers, body, signal: request.signal });
}

/** What was unpacked since the memory was last given back. The runtime sees the few hundred bytes that came in, and waits: eight of them were 400 MB. */
let opened = 0;
const LET_GO = 48 * MB;
/** Telemetry packs ten to forty times smaller. */
const MOST_TIMES = 100;

/** The body as it was before it was compressed. */
export async function readBody(request: Request, most = MOST_BYTES, from: From = "server"): Promise<Uint8Array<ArrayBuffer>> {
  const encoding = request.headers.get("content-encoding")?.trim().toLowerCase() || "identity";
  const tooLarge = () => new BodyRefused(413, `This is over ${most / 1024 / 1024} MB. Send it in smaller parts.`);
  const sent = await received(request, most, tooLarge, from);
  if (encoding === "identity") return sent;
  const open = OPEN[encoding];
  if (!open) throw new BodyRefused(415, `Vigie does not read ${encoding.slice(0, 40)}. Send gzip, deflate, br, or nothing compressed.`);
  const mayBe = Math.min(most, 8 * MB + sent.byteLength * MOST_TIMES);
  try {
    const bytes = new Uint8Array(open(sent, { maxOutputLength: mayBe }));
    opened += bytes.byteLength;
    return bytes;
  } catch (error) {
    opened += mayBe;
    throw (error as { code?: string }).code === "ERR_BUFFER_TOO_LARGE" ? (mayBe < most ? new BodyRefused(413, "This is more than a hundred times larger once unpacked. Send it in smaller parts.") : tooLarge()) : new BodyRefused(400, `This is not ${encoding}.`);
  } finally {
    if (opened > LET_GO) {
      opened = 0;
      Bun.gc(true);
    }
  }
}
