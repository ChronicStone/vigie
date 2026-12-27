import { classifyHost, isPublicRoutableHost } from "@better-auth/core/utils/host";
import { normalizeIP } from "@better-auth/core/utils/ip";
import { lookup } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP } from "node:net";
import { nextTick } from "node:process";
import { Readable } from "node:stream";
import { can } from "../access/can.ts";
import { type Doer } from "../access/types.ts";
import { isOperatorToken } from "../state/tokens.ts";
import { HttpError } from "./http-error.ts";

export const METADATA_REFUSED = "This address is not allowed.";
export const PRIVATE_REFUSED = "Only an owner can add an address on the private network.";
/** Through a proxy, a name this machine does not know may lead anywhere. */
const UNKNOWN_REFUSED = "This server cannot find this name by itself, only its proxy can. An owner can add it.";

/** The addresses where a cloud keeps the keys of its machines. Always refused, even for owners. */
const METADATA = new BlockList();
METADATA.addSubnet("169.254.0.0", 16);
METADATA.addAddress("100.100.100.200");
METADATA.addAddress("192.0.0.192");
METADATA.addSubnet("fd00:ec2::", 32, "ipv6");

const pairToIpv4 = (hi: number, lo: number) => `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;

/** Extracts an embedded IPv4 from compatible (::/96), translated (::ffff:0:0:0/96), NAT64 (64:ff9b::/96, 64:ff9b:1::/48), or 6to4 (2002::/16). */
function embeddedIpv4(expanded: string): string | null {
  const g = expanded.split(":").map((part) => Number.parseInt(part, 16));
  if (g.length !== 8) return null;
  const zero4 = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0;
  if (zero4 && g[4] === 0 && g[5] === 0 && (g[6]! !== 0 || g[7]! > 1)) return pairToIpv4(g[6]!, g[7]!);
  if (zero4 && g[4] === 0xffff && g[5] === 0) return pairToIpv4(g[6]!, g[7]!);
  if (g[0] === 0x0064 && g[1] === 0xff9b && ((g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) || g[2] === 1)) return pairToIpv4(g[6]!, g[7]!);
  if (g[0] === 0x2002) return pairToIpv4(g[1]!, g[2]!);
  return null;
}

/** True when `host` is a cloud instance metadata address or hostname in any IPv4/IPv6 encoding. */
export function isMetadata(host: string): boolean {
  let clean = host.trim().replace(/^\[|\]$/g, "").replace(/%.*$/, "").replace(/\.+$/, "").toLowerCase();
  if (!clean) return false;
  // Normalize decimal, octal, hex, or shorthand IPv4 literals via WHATWG URL before classifying.
  if (isIP(clean) === 0 && !clean.includes(":") && URL.canParse(`http://${clean}/`)) {
    const parsed = new URL(`http://${clean}/`).hostname.replace(/^\[|\]$/g, "");
    if (isIP(parsed) !== 0) clean = parsed;
  }
  const info = classifyHost(clean);
  if (info.kind === "cloudMetadata") return true;
  if (info.literal === "ipv4") return METADATA.check(info.canonical, "ipv4");
  if (info.literal !== "ipv6") return false;
  if (METADATA.check(clean, "ipv6")) return true;
  const embedded = embeddedIpv4(normalizeIP(clean, { ipv6Subnet: 128 }));
  return embedded !== null && METADATA.check(embedded, "ipv4");
}

/** True when `host` is loopback, private, link-local, metadata, reserved, or a bare internal service name. */
export function isPrivateHost(host: string): boolean {
  const clean = host.trim().replace(/^\[|\]$/g, "").replace(/%.*$/, "").replace(/\.+$/, "").toLowerCase();
  if (!clean || isMetadata(clean) || !isPublicRoutableHost(clean)) return true;
  return isIP(clean) === 0 && !clean.includes(".");
}

/** Owners in the app (and local mode) may target private addresses; for applied definitions, an operator's token may too. */
export function mayUsePrivateAddress(by: Pick<Doer, "access">, { forDefinitions = false }: { forDefinitions?: boolean } = {}): boolean {
  if (can(by.access, "owners:manage")) return true;
  return forDefinitions && by.access.principal.type === "service" && isOperatorToken(by.access.principal.tokenId);
}

export type AddressOptions = { allowPrivate?: boolean; requireHttps?: boolean };
export type ResolvedAddress = { address: string; family: 4 | 6 };

/** Validates scheme, metadata block, and (unless trusted) private-network block. Closed by default. A name and password in it are sent as such, see `fetchChecked`. */
export function checkAddress(url: string, { allowPrivate = false, requireHttps = false }: AddressOptions = {}): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new HttpError(400, "That is not a valid URL.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new HttpError(400, "This is not a web address.");
  if (requireHttps && parsed.protocol !== "https:") throw new HttpError(400, "The address must start with https.");
  const host = parsed.hostname.replace(/^\[|\]$/g, "");
  if (isMetadata(host)) throw new HttpError(400, METADATA_REFUSED);
  if (!allowPrivate && isPrivateHost(host)) throw new HttpError(403, PRIVATE_REFUSED);
  return parsed.toString();
}

function assertAddresses(addresses: readonly ResolvedAddress[], allowPrivate: boolean) {
  for (const { address } of addresses) {
    if (isMetadata(address)) throw new HttpError(400, METADATA_REFUSED);
    if (!allowPrivate && isPrivateHost(address)) throw new HttpError(403, PRIVATE_REFUSED);
  }
}

/** Save-time check that also inspects DNS answers when the host resolves. Unresolvable public names stay saveable and are checked again on call. */
export async function checkAddressLive(url: string, options: AddressOptions = {}): Promise<string> {
  const checked = checkAddress(url, options);
  const host = new URL(checked).hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) !== 0) return checked;
  const resolved = (await lookup(host, { all: true, verbatim: true }).catch(() => [])) as ResolvedAddress[];
  if (!resolved.length && !options.allowPrivate && proxyFor(new URL(checked))) throw new HttpError(403, UNKNOWN_REFUSED);
  assertAddresses(resolved, options.allowPrivate ?? false);
  return checked;
}

/** The proxy that `HTTP_PROXY`, `HTTPS_PROXY` and `NO_PROXY` say for an address: on some servers it is the only way out. */
export function proxyFor({ protocol, hostname, host }: URL, env: Record<string, string | undefined> = process.env): string | undefined {
  const proxy = protocol === "https:" ? env.HTTPS_PROXY || env.https_proxy : env.HTTP_PROXY || env.http_proxy;
  if (!proxy) return undefined;
  const direct = (env.NO_PROXY || env.no_proxy || "").split(",").map((each) => each.trim().toLowerCase().replace(/^\*?\./, "")).filter(Boolean);
  return direct.some((each) => each === "*" || each === host || each === hostname || hostname.endsWith(`.${each}`)) ? undefined : proxy;
}

type Resolved = { url: URL; addresses: ResolvedAddress[]; proxy?: string };
/** Resolves DNS once and validates every returned IP so the connection pins to the validated answers without TOCTOU. Through a proxy it is the proxy that finds the name: what this machine knows of it is checked. When it knows nothing, an owner answers for it. */
export async function resolveChecked(url: string, options: AddressOptions = {}): Promise<Resolved> {
  const parsed = new URL(checkAddress(url, options));
  const host = parsed.hostname.replace(/^\[|\]$/g, "");
  const proxy = proxyFor(parsed);
  if (proxy) {
    await checkAddressLive(url, options);
    return { url: parsed, addresses: [], proxy };
  }
  const kind = isIP(host);
  if (kind !== 0) return { url: parsed, addresses: [{ address: host, family: kind as 4 | 6 }] };
  const resolved = (await lookup(host, { all: true, verbatim: true })) as ResolvedAddress[];
  if (!resolved.length) throw Object.assign(new Error(`Could not resolve ${host}`), { code: "ENOTFOUND" });
  assertAddresses(resolved, options.allowPrivate ?? false);
  return { url: parsed, addresses: resolved };
}

/** The way an address is written once it was read, `https://shop.example/` for `https://shop.example`. Checks nothing. */
export const sameAddress = (url: string) => (URL.canParse(url) ? new URL(url).toString() : url);

/** Closed by default: refuses cloud metadata for everyone and private addresses unless `allowPrivate` is true. */
export const checkMonitorUrl = (url: string, allowPrivate = false) => checkAddress(url, { allowPrivate });

const plain = (encoded: string) => { try { return decodeURIComponent(encoded); } catch { return encoded; } };
const NO_BODY = new Set([204, 205, 304]);

export type CheckedFetchInit = {
  method?: string;
  headers?: HeadersInit;
  body?: string | Uint8Array;
  signal?: AbortSignal;
  allowPrivate?: boolean;
  requireHttps?: boolean;
  /** Pre-resolved addresses from `resolveChecked`, avoiding a second DNS lookup. */
  resolved?: Resolved;
};

/**
 * Outbound HTTP(S) call with single-resolution DNS validation and socket IP pinning. Never follows redirects.
 * Closed by default: refuses cloud metadata for everyone and private/loopback/link-local addresses unless `allowPrivate: true`.
 */
export async function fetchChecked(input: string, init: CheckedFetchInit = {}): Promise<Response> {
  const { allowPrivate = false, requireHttps = false, method = "GET", body, signal } = init;
  const { url: given, addresses, proxy } = init.resolved ?? (await resolveChecked(input, { allowPrivate, requireHttps }));
  signal?.throwIfAborted();
  const url = new URL(given);
  const { username, password } = url;
  url.username = url.password = "";
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const headers: Record<string, string> = {};
  if (init.headers) new Headers(init.headers).forEach((value, key) => { headers[key] = value; });
  headers.host = url.host;
  // Some firewalls refuse whoever does not say its name.
  headers["user-agent"] ??= "Vigie";
  if (username || password) headers.authorization ??= `Basic ${Buffer.from([username, password].map(plain).join(":")).toString("base64")}`;
  // node:http does not decompress responses automatically, so ask for plain bytes.
  if (!Object.keys(headers).some((key) => key.toLowerCase() === "accept-encoding")) headers["accept-encoding"] = "identity";
  const payload = body === undefined ? undefined : typeof body === "string" ? Buffer.from(body) : Buffer.from(body);
  if (payload !== undefined && !Object.keys(headers).some((key) => key.toLowerCase() === "content-length")) headers["content-length"] = String(payload.byteLength);

  if (proxy) return fetch(url, { proxy, method, headers, body: payload, signal, redirect: "manual" });

  const pinned = addresses[0]!;
  const send = url.protocol === "https:" ? httpsRequest : httpRequest;
  return new Promise<Response>((resolve, reject) => {
    let settled = false;
    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      reject(signal?.aborted && signal.reason !== undefined ? signal.reason : error);
    };
    const req = send(
      url,
      {
        agent: false,
        method,
        headers,
        signal,
        ...(url.protocol === "https:" && { servername: isIP(host) === 0 ? host : undefined }),
        lookup: (_hostname, options, callback) => {
          if (typeof options === "object" && options.all) nextTick(callback as (err: null, addresses: ResolvedAddress[]) => void, null, addresses);
          else nextTick(callback as (err: null, address: string, family: number) => void, null, pinned.address, pinned.family);
        },
      },
      (res) => {
        if (settled) return void res.resume();
        settled = true;
        const status = res.statusCode ?? 500;
        const responseHeaders = new Headers();
        for (const [name, value] of Object.entries(res.headers)) {
          if (Array.isArray(value)) for (const item of value) responseHeaders.append(name, item);
          else if (value !== undefined) responseHeaders.append(name, value);
        }
        const empty = method === "HEAD" || NO_BODY.has(status);
        if (empty) res.resume();
        try {
          resolve(new Response(empty ? null : (Readable.toWeb(res) as unknown as ReadableStream), { status, statusText: res.statusMessage, headers: responseHeaders }));
        } catch (error) {
          res.destroy();
          reject(error);
        }
      },
    );
    req.once("error", fail);
    req.once("upgrade", (res, socket) => {
      res.destroy();
      socket.destroy();
      fail(new HttpError(502, "Unexpected protocol upgrade."));
    });
    req.once("close", () => fail(new Error("Connection closed before a response.")));
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

/** Reads at most `maxBytes` of a response body and cancels the rest, so a peer cannot exhaust memory. */
export async function readTextLimit(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    const bytes = chunk as Uint8Array;
    if (size + bytes.byteLength > maxBytes) {
      chunks.push(bytes.subarray(0, maxBytes - size));
      await response.body.cancel().catch(() => {});
      break;
    }
    chunks.push(bytes);
    size += bytes.byteLength;
  }
  return Buffer.concat(chunks).toString("utf8");
}
