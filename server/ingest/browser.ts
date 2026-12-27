import { visitorAt } from "../lib/address.ts";
/**
 * What a page may send. Its key is in the page, so anyone can read it: it sends and never reads, only from the sites on
 * its list, so many times a minute, and always under the name of its own service.
 */
export type BrowserKey = { origins: string[]; service: string; perMinute: number };
export const USUAL_PER_MINUTE = 1_000;
/** One request of a page, once unpacked. */
export const MOST_FROM_A_PAGE = 1024 * 1024;

const ORIGIN = /^https?:\/\/(?:\*\.)?[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::\d{1,5})?$/;
/** `https://shop.example`, or `https://*.shop.example` for every site under it. Null when it is neither. */
export function siteNamed(text: string) {
  const site = text.trim().toLowerCase().replace(/\/+$/, "");
  return ORIGIN.test(site) ? site : null;
}

/** A port of one's own machine changes with the app that runs, so without one it means all of them. */
const OWN_MACHINE = /^(https?:\/\/(?:localhost|127\.0\.0\.1)):\d+$/;
export function mayComeFrom(origin: string, sites: readonly string[]) {
  const asked = origin.toLowerCase();
  const anyPort = OWN_MACHINE.exec(asked)?.[1];
  if (anyPort && sites.includes(anyPort)) return true;
  return sites.some((site) => {
    const [start, end] = site.split("*.") as [string, string?];
    return end === undefined ? asked === site : asked.startsWith(start) && asked.endsWith(`.${end}`) && !asked.slice(start.length, -end.length - 1).includes("/");
  });
}

/** A page of someone's own machine, which is where a local Vigie runs too. */
export function isOnThisMachine(origin: string) {
  try {
    const { hostname } = new URL(origin);
    return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]" || /\.(?:localhost|test|local)$/.test(hostname);
  } catch {
    return false;
  }
}

type Bucket = { left: number; at: number };
const buckets = new Map<string, Bucket>();
const MOST_BUCKETS = 20_000;

/** Seconds to wait, or 0 when it may go on. A bucket fills again over a minute, so a burst is fine and a flood is not. */
function take(name: string, perMinute: number, now: number, /** How many it counts as. */ many = 1) {
  const known = buckets.get(name);
  const left = known ? Math.min(perMinute, known.left + ((now - known.at) / 60_000) * perMinute) : perMinute;
  buckets.delete(name);
  if (buckets.size >= MOST_BUCKETS) buckets.delete(buckets.keys().next().value!);
  buckets.set(name, { left: left >= 1 ? left - many : left, at: now });
  return left >= 1 ? 0 : Math.ceil(((1 - left) / perMinute) * 60);
}

const ofOne = (perMinute: number) => Math.max(60, Math.ceil(perMinute / 5));
/** Whoever has one address of IPv6 has all those that begin as it does. */
const nameOf = (key: string, address: string) => `${key}|${visitorAt(address)}`;
/** One visitor never uses up what every visitor shares. */
export function waitBefore(key: string, { perMinute }: Pick<BrowserKey, "perMinute">, address: string | null, now = Date.now()) {
  const alone = address ? take(nameOf(key, address), ofOne(perMinute), now) : 0;
  return alone || take(key, perMinute, now);
}
/** Vigie's own pages send 30 KB at most, unless one event is larger. A request that brings more counts as several. */
const ONE = 32 * 1024;
export function alsoCounts(key: string, { perMinute }: Pick<BrowserKey, "perMinute">, address: string | null, bytes: number, now = Date.now()) {
  const more = Math.ceil(bytes / ONE) - 1;
  if (more <= 0) return;
  if (address) take(nameOf(key, address), ofOne(perMinute), now, more);
  take(key, perMinute, now, more);
}
