import { KEYS, mayComeFrom, MOST_THROUGH_A_RELAY, OF_A_PAGE, OF_A_RELEASE, type Passing, RELEASED, SENT } from "./paths.ts";
import { unseen } from "./unseen.ts";
import { inDevelopment } from "./runtime.ts";
import { say } from "./say.ts";
import { plain, visitorAt } from "./visitor.ts";

/**
 * For a Vigie that browsers and a CI cannot reach: the app takes what they send, under its own address, and passes it on.
 * It lets through what is on the lists of `paths.ts` and nothing else, so that it opens no other door of Vigie. What pages
 * send and what a CI says are two functions, on two addresses: having one never opens the other.
 */
type Origins = readonly string[] | ((origin: string) => boolean);
type Common<Of = Request> = {
  /** Where Vigie answers this app. None: what a page sends is taken and dropped. */
  url: string | undefined;
  /**
   * How many proxies of yours a request crosses before this app: 1 behind nginx or a load balancer, 2 with a CDN before it. The
   * visitor is the address that the furthest of them saw. What stands before it in `x-forwarded-for` anybody can write, and is not read.
   */
  proxies?: number | undefined;
  /** Who sends, when this host has a word of its own for it. It wins over `proxies`. By it each visitor has a limit of their own, and Vigie says from which country a visit is. */
  ip?: ((request: Of) => string | null | undefined) | undefined;
};
export type RelayRules = {
  /** The names that pages may send under. What says another one is refused. */
  services?: readonly string[] | undefined;
} & (
    | {
        /** The key of a page, `vb_…`, for pages that hold none. */
        key: string;
        /** The sites whose pages may send: `https://shop.example`, or `https://*.shop.example` for every site under it. */
        origins: Origins;
      }
    | { key?: undefined; origins?: Origins | undefined }
  );
export type RelayOptions<Of = Request> = Common<Of> & RelayRules;
export type RelayReleasesOptions<Of = Request> = Common<Of>;
/** What this reads of a request, whatever answers it. */
export type Asked = {
  method: string;
  /** Its path and its query, as they came. */
  url: string;
  headers: Readonly<Record<string, string | string[] | undefined>>;
  body: AsyncIterable<Uint8Array | string>;
  /** Of who sends, as the app knows it. */
  ip: string | null;
};
export type Relayed = { status: number; headers: Record<string, string>; body: string };

type Rules = Passing & { most: number; within: number; /** For each visitor. */ perMinute: number; /** For all of them, whoever they say they are. */ inAll: number; atOnce: number };
const PAGE: Rules = { ...OF_A_PAGE, most: MOST_THROUGH_A_RELAY, within: 2_000, perMinute: 300, inAll: 6_000, atOnce: 64 };
/** It comes zipped, and is held whole while it passes. */
const RELEASE: Rules = { ...OF_A_RELEASE, most: 16 * 1024 * 1024, within: 60_000, perMinute: 1_200, inAll: 6_000, atOnce: 8 };
/** After Vigie did not answer, for so long no page has to wait for it. */
const AWAY_MS = 15_000;

const ofPage = new RegExp(`^${KEYS.browser}[\\w-]+$`);
const ofRelease = new RegExp(`^bearer ${KEYS.deploy}[\\w-]+$`, "i");
/** Not the folder that version 1 pushed. */
const RELEASES: readonly string[] = [RELEASED.deployments, RELEASED.sourceMaps, RELEASED.plan, RELEASED.apply];

type Bucket = { left: number; at: number };
/** Of a bucket that fills again, so many a minute. The seconds to wait are 0 when there was one left. */
function takeOne(bucket: Bucket | undefined, perMinute: number, now: number): [next: Bucket, seconds: number] {
  const left = bucket ? Math.min(perMinute, bucket.left + ((now - bucket.at) / 60_000) * perMinute) : perMinute;
  return left >= 1 ? [{ left: left - 1, at: now }, 0] : [{ left, at: now }, Math.ceil(((1 - left) / perMinute) * 60)];
}

const FORWARDED = ["x-forwarded-for", "forwarded", "x-real-ip"];
/** What to set, for an app that names no proxy. Adonis has a word of its own for it. */
const NAME_THEM = 'Say how many proxies stand in front of this app: relay({ proxies: 1 }). In Express, app.set("trust proxy", 1) does it too.';

/** So many a minute for each visitor and for all of them, and so many at once. */
function counted({ perMinute, inAll, atOnce }: Rules, now: () => number, advice = NAME_THEM) {
  const MOST_KNOWN = 10_000;
  const buckets = new Map<string, Bucket>();
  let all: Bucket | undefined;
  let open = 0;
  /** Behind a proxy that nobody has named, everybody has its address. */
  function sayAlike({ ip, headers }: Asked, isRefused: boolean) {
    const passedOn = FORWARDED.map((name) => one(headers[name])).filter(Boolean).join();
    const isUnread = passedOn !== "" && !(ip && passedOn.includes(ip));
    if (isRefused ? isUnread || !ip || buckets.size === 1 : isUnread && inDevelopment()) say(`Every visitor of the relay seems to come from one address, so they share one limit. ${advice}`);
  }
  return {
    /** Seconds to wait, or 0. One that nobody knows has only the limit of all: alone, a visitor who sends too much would stop the others. */
    wait(asked: Asked) {
      let seconds = 0;
      if (asked.ip) {
        const who = visitorAt(asked.ip);
        const [next, wait] = takeOne(buckets.get(who), perMinute, now());
        // The one that was seen the longest ago is forgotten first.
        buckets.delete(who);
        if (buckets.size >= MOST_KNOWN) buckets.delete(buckets.keys().next().value!);
        buckets.set(who, next);
        seconds = wait;
      }
      // What is refused to one of them takes nothing from the others.
      if (!seconds) [all, seconds] = takeOne(all, inAll, now());
      sayAlike(asked, seconds > 0);
      return seconds;
    },
    isFull: () => open >= atOnce,
    async hold<T>(run: () => Promise<T>) {
      open++;
      try {
        return await run();
      } finally {
        open--;
      }
    },
  };
}

class Unread extends Error {
  constructor(readonly status: 400 | 408 | 413, message: string) {
    super(message);
  }
}
function whole(parts: readonly Uint8Array[], size: number) {
  const all = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
}
/** Whole, or refused as soon as it is known to be too large or too slow. */
async function read(body: Asked["body"], { most, within }: Rules, length: number): Promise<Uint8Array<ArrayBuffer>> {
  const tooLarge = () => new Unread(413, "The body is too large.");
  if (length > most) throw tooLarge();
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Unread(408, "The body took too long to arrive.")), within);
  });
  const parts: Uint8Array[] = [];
  let size = 0;
  // Not `for await`: to leave one closes the connection, before the answer has gone.
  const chunks = body[Symbol.asyncIterator]();
  try {
    for (;;) {
      const next = chunks.next();
      next.catch(() => {});
      const { done, value } = await Promise.race([next, late]);
      if (done) return whole(parts, size);
      const part = typeof value === "string" ? new TextEncoder().encode(value) : value;
      if ((size += part.length) > most) throw tooLarge();
      parts.push(part);
    }
  } catch (error) {
    throw error instanceof Unread ? error : new Unread(400, "The body did not arrive whole.");
  } finally {
    clearTimeout(timer!);
  }
}

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
const says = (status: number, error: string, headers: Record<string, string> = {}): Relayed => ({ status, headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ error }) });
/** What was not read is still on its way, so the connection cannot be used again. */
const CLOSE = { connection: "close" };

type Inside = { ask?: typeof fetch; now?: () => number; /** What to set when every visitor has one address, in the words of a framework. */ advice?: string };
type Answer = (asked: Asked) => Promise<Relayed>;
const NOT_HERE = says(404, "Nothing answers here.", CLOSE);

function passing(url: string | undefined, rules: Rules, ask: typeof fetch) {
  const vigie = url?.replace(/\/+$/, "");
  return vigie && ((to: string, { headers, ip }: Asked, query: URLSearchParams, body: Uint8Array<ArrayBuffer>) => {
    const kept = new URLSearchParams(rules.query.flatMap((name) => query.getAll(name).slice(0, 1).map((value) => [name, value])));
    const sent = new Headers();
    for (const name of rules.headers) {
      const value = one(headers[name]);
      if (value) sent.set(name, value);
    }
    // Only what the app knows. What the sender wrote there itself is worth nothing.
    if (ip) sent.set("x-forwarded-for", ip);
    return unseen(() => ask(`${vigie}${to}${kept.size ? `?${kept}` : ""}`, { method: "POST", headers: sent, body, redirect: "error", signal: AbortSignal.timeout(rules.within) }));
  });
}
const halves = (url: string) => {
  const [at = "", search] = url.replace(/^[a-z]+:\/\/[^/?]*/i, "").split("?", 2);
  return [at, new URLSearchParams(search)] as const;
};

/** Whether a page says only names that it may. One that says none has the name of its key. */
function saysOnly(services: readonly string[], body: Uint8Array): boolean {
  const text = new TextDecoder().decode(body);
  const all = (text.trimStart().startsWith("[") ? (JSON.parse(text) as unknown[]) : text.split("\n").filter((line) => line.trim()).map((line) => JSON.parse(line) as unknown)) as { service?: unknown; "service.name"?: unknown }[];
  return all.every((event) => [event?.service, event?.["service.name"]].every((name) => name === undefined || (typeof name === "string" && services.includes(name))));
}

/** Of any request, whatever answers it. Never throws. */
export function ofPages({ url, key, origins, services }: Omit<Common, "ip"> & RelayRules, { ask = fetch, now = Date.now, advice }: Inside = {}): Answer {
  if (key && !ofPage.test(key)) throw new Error(`[vigie] The key of a relay is that of a page, which begins with ${KEYS.browser}. Anybody can send through it, and any other key opens more than that.`);
  if (key && !origins) throw new Error("[vigie] A relay that adds a key needs `origins`: without them any site sends through it.");
  const isOurs = typeof origins === "function" ? origins : (origin: string) => !origins || mayComeFrom(origin, origins);
  const pages = counted(PAGE, now, advice);
  const pass = passing(url, PAGE, ask);
  let awayUntil = 0;
  /** A page never waits for a Vigie that is away, and never hears of it: its visitor has nothing to do with that. */
  return async (asked) => {
    const [at, query] = halves(asked.url);
    if (!at.endsWith(SENT.events) || (asked.method !== "POST" && asked.method !== "OPTIONS")) return NOT_HERE;
    const origin = one(asked.headers.origin);
    const isKnown = origin !== undefined && origin !== "null" && isOurs(origin);
    const forIt: Record<string, string> = { vary: "origin", ...(isKnown ? { "access-control-allow-origin": origin, "access-control-expose-headers": "retry-after" } : {}) };
    if (!isKnown) return says(403, "This app takes nothing from this site.", { ...forIt, ...CLOSE });
    if (asked.method === "OPTIONS") return { status: 204, headers: { ...forIt, "access-control-allow-methods": "POST", "access-control-allow-headers": "content-type", "access-control-max-age": "86400" }, body: "" };
    if (key) query.set("key", key);
    const keys = query.getAll("key");
    if (keys.length > 1 || keys.some((each) => !ofPage.test(each))) return says(403, `The key of a page begins with ${KEYS.browser}`, { ...forIt, ...CLOSE });
    const taken: Relayed = { status: 202, headers: forIt, body: "" };
    const wait = pages.wait(asked);
    if (wait || pages.isFull()) return says(429, "Too many requests.", { ...forIt, ...CLOSE, "retry-after": String(wait || 1) });
    try {
      return await pages.hold(async () => {
        const body = await read(asked.body, PAGE, Number(asked.headers["content-length"]));
        if (services && !saysOnly(services, body)) return says(403, `Pages send under ${services.join(", ")} here.`, forIt);
        if (!pass || now() < awayUntil) return taken;
        try {
          const { status, headers, body: answer } = await pass(SENT.events, asked, query, body);
          await answer?.cancel();
          // 404 and what is above 499 come from what stands in front of a Vigie that restarts.
          if (status === 404 || status >= 500) throw new Error(`Vigie answered ${status}`);
          const later = headers.get("retry-after");
          return { status, headers: { ...forIt, ...(later ? { "retry-after": later } : {}) }, body: "" };
        } catch {
          awayUntil = now() + AWAY_MS;
          return taken;
        }
      });
    } catch (error) {
      return error instanceof Unread ? says(error.status, error.message, { ...forIt, ...CLOSE }) : says(400, "This is not what a page sends.", { ...forIt, ...CLOSE });
    }
  };
}

/** A CI is told what happened: it can try again, and somebody reads what it says. */
export function ofReleases({ url }: Omit<Common, "ip">, { ask = fetch, now = Date.now, advice }: Inside = {}): Answer {
  const builds = counted(RELEASE, now, advice);
  const pass = passing(url, RELEASE, ask);
  return async (asked) => {
    const [at, query] = halves(asked.url);
    const to = RELEASES.find((path) => at.endsWith(path));
    if (!to || asked.method !== "POST") return NOT_HERE;
    if (!ofRelease.test(one(asked.headers.authorization) ?? "")) return says(401, `This takes the key of a deploy, which begins with ${KEYS.deploy}`, CLOSE);
    const wait = builds.wait(asked);
    if (wait || builds.isFull()) return says(wait ? 429 : 503, "Too many calls at once.", { ...CLOSE, "retry-after": String(wait || 1) });
    if (!pass) return says(503, "This app has no Vigie.", CLOSE);
    try {
      return await builds.hold(async () => {
        const answer = await pass(to, asked, query, await read(asked.body, RELEASE, Number(asked.headers["content-length"])));
        const later = answer.headers.get("retry-after");
        return { status: answer.status, headers: { "content-type": answer.headers.get("content-type") ?? "application/json", ...(later ? { "retry-after": later } : {}) }, body: await answer.text() };
      });
    } catch (error) {
      return error instanceof Unread ? says(error.status, error.message, CLOSE) : says(503, "Vigie does not answer this app.");
    }
  };
}

/** One that is no address is nobody's. Some proxies write its port beside it. */
function addressIn(text: string | null | undefined): string | null {
  const address = plain((text ?? "").trim().replace(/^\[(.*)\](:\d+)?$/, "$1").replace(/%.*$/, "")).replace(/^([\d.]+):\d+$/, "$1");
  return /^(?=.*[.:])[\da-f:.]{2,45}$/i.test(address) ? address : null;
}
/** Read from the right, and only as far as the proxies that the app counts. `peer`: who is connected to this server, when it says so. */
function furthest(forwarded: string | string[] | null | undefined, proxies: number, peer?: string): string | null {
  const hops = [...String(forwarded ?? "").split(",").map((hop) => hop.trim()).filter(Boolean), ...(peer === undefined ? [] : [peer])];
  // Without the one that is connected, the first that is known is what the nearest proxy wrote.
  return hops[Math.max(0, hops.length - proxies - (peer === undefined ? 0 : 1))] ?? null;
}

/** `connection` is between a server of Node and who asks it: no other host takes it from an app. */
const answering = (answer: Answer, { ip, proxies = 0 }: Pick<Common, "ip" | "proxies">) => async (request: Request): Promise<Response> => {
  const nothing: AsyncIterable<Uint8Array> = { async *[Symbol.asyncIterator]() {} };
  const { status, headers, body } = await answer({ method: request.method, url: request.url, headers: Object.fromEntries(request.headers), body: (request.body as unknown as AsyncIterable<Uint8Array> | null) ?? nothing, ip: addressIn(ip ? ip(request) : proxies > 0 ? furthest(request.headers.get("x-forwarded-for"), proxies) : null) });
  const { connection: _, ...rest } = headers;
  return new Response(body || null, { status, headers: rest });
};

/** What Node, Express and Nest give. `ip` is what Express knows of who sends, once it trusts its proxy. Node says `undefined` of what it does not know, which an app may keep apart from what is left out. */
type NodeRequest = AsyncIterable<Uint8Array> & Pick<Asked, "headers"> & { readableEnded?: boolean | undefined; method?: string | undefined; url?: string | undefined; originalUrl?: string | undefined; ip?: string | undefined; socket?: { remoteAddress?: string | undefined } | undefined };
type NodeResponse = { writeHead(status: number, headers: Record<string, string>): { end(body: string): unknown } };
export const answeringNodeWith = (answer: Answer, ipOf = ({ ip, socket }: NodeRequest): string | null | undefined => ip ?? socket?.remoteAddress) => async (request: NodeRequest, response: NodeResponse): Promise<void> => {
  if (request.readableEnded && Number(request.headers["content-length"])) say("The relay gets a request whose body has been read already, so nothing of it is passed on. Put it before what reads the bodies.");
  const { status, headers, body } = await answer({ method: request.method ?? "GET", url: request.originalUrl ?? request.url ?? "/", headers: request.headers, body: request, ip: addressIn(ipOf(request)) });
  response.writeHead(status, headers).end(body);
};

const ipOfNode = ({ ip, proxies = 0 }: Pick<Common<NodeRequest>, "ip" | "proxies">) => ip ?? (proxies > 0 ? ({ headers, socket }: NodeRequest) => furthest(headers["x-forwarded-for"], proxies, socket?.remoteAddress ?? "") : undefined);

/**
 * For a Vigie that pages cannot reach: they send to the app, and it passes it on. Under any path, which is the `url` of the
 * page: `/vigie` takes `/vigie/v1/events`.
 *
 *     const handle = relay({ url, key, origins: ["https://shop.example"], services: ["shop-web"], proxies: 1 });
 *     export { handle as POST, handle as OPTIONS };
 */
export const relay = Object.assign((options: RelayOptions) => answering(ofPages(options), options), {
  /** The same for a server of Node, Express or Nest: `app.use("/vigie", relay.node({ … }))`, before whatever reads the bodies. */
  node: (options: RelayOptions<NodeRequest>) => answeringNodeWith(ofPages(options), ipOfNode(options)),
});
/** For a CI that cannot reach Vigie either: what `vigie deploy` says of a release, with the `vd_` key that the CI holds. Never at the address of the pages. */
export const relayReleases = Object.assign((options: RelayReleasesOptions) => answering(ofReleases(options), options), {
  node: (options: RelayReleasesOptions<NodeRequest>) => answeringNodeWith(ofReleases(options), ipOfNode(options)),
});
