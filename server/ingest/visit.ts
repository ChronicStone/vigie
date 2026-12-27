import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Asking } from "../access/asking.ts";
import { type OfProject } from "../access/types.ts";
import { config } from "../config.ts";

/**
 * Which views are one visit, with nothing kept in the browser and nobody recognised the day after.
 *
 * A browser is known by a number made of its address, its name and the salt of the day. The address goes at once. The salt
 * is random, and it is gone half an hour after midnight, so whoever holds everything Vigie stored cannot tell that two
 * visits are of one person. A visit has a random name of its own, which says nothing of the browser.
 *
 * It ends after 30 minutes without a word, and one that is open at midnight goes on: that is why the salt of the day before
 * is still there for those 30 minutes. Two people behind one address with the same browser are one visit.
 */
const MINUTE = 60_000;
export const PAUSE = 30 * MINUTE;
/** They did something less than this ago. */
const NOW = 5 * MINUTE;
/** Browsers remembered in one day. Beyond, the one that was silent longest is forgotten first: it would count as a new visit. */
const MOST = 50_000;
/** Said by the same act of the page, a millisecond apart. */
const SAME = 50;

export type Place = { project: string; environment: string; service: string };
/** `page`: the one they are on, and since when. `left`: when the last page that they left had begun. */
export type Open = { visit: string; began: number; heard: number; place?: Place; page?: string; since?: number; left?: number; user?: string };
/** What is known of whoever asks, by service: whether everybody has one address, with how many browsers. */
type Front = { address: string; differ: boolean; agents: Set<string>; behind: boolean };
type Day = { day: string; salt: string; open: Map<string, Open>; fronts: Map<string, Front> };
type Before = Day & { until: number };
type Kept = { salt: string; open: [string, Open][] };
type Who = Pick<Asking, "ip" | "userAgent" | "isBehind"> | null;

const file = join(config.dataDir, "visits-of-today.json");
const calendar = new Intl.DateTimeFormat("en-CA", { timeZone: config.timezone, year: "numeric", month: "2-digit", day: "2-digit" });
const dayAt = (time: number) => calendar.format(time);
const named = (salt: string, ...parts: (string | null | undefined)[]) => new Bun.CryptoHasher("sha256").update([salt, ...parts].join("\n")).digest("hex").slice(0, 16);
const random = () => Buffer.from(crypto.getRandomValues(new Uint8Array(8))).toString("hex");
const begun = (day: string, salt: string = crypto.randomUUID(), open: [string, Open][] = []): Day => ({ day, salt, open: new Map(open), fronts: new Map() });

let today: Day | undefined;
/** The day before, for the visits that are open at midnight. */
let before: Before | undefined;
let isSaved = true;

/** The day that it is. The first question after midnight begins one, and the clock lets go of the one before. */
function dayOf(now: number): Day {
  const day = dayAt(now);
  today ??= read();
  if (before && now >= before.until) [before, isSaved] = [undefined, false];
  if (today?.day === day) return today;
  // The clock of the machine was put back by a second at midnight: the day before does not come again.
  if (today && today.day > day) return today;
  const stillOpen = today && [...today.open.values()].some(({ heard }) => now - heard <= PAUSE);
  before = stillOpen ? { ...today!, until: now + PAUSE } : undefined;
  today = begun(day);
  save(now);
  return today;
}
function read(): Day | undefined {
  try {
    if (!existsSync(file)) return undefined;
    const { day, salt, open, before: old } = JSON.parse(readFileSync(file, "utf8")) as Kept & { day: string; before?: Kept & { until: number } };
    if (old) before = { ...begun("", old.salt, old.open), until: old.until };
    return begun(day, salt, open);
  } catch (error) {
    console.error(`Could not read ${file}, so the visits that are open now are counted again: ${String(error)}`);
    return undefined;
  }
}
/** For a restart, and for nothing else: the salt, and the visits that may go on. Never who somebody is. */
function save(now: number) {
  isSaved = true;
  if (!today) return;
  const kept = ({ salt, open }: Day): Kept => ({ salt, open: [...open].flatMap(([id, { user: _, ...one }]): [string, Open][] => (now - one.heard <= PAUSE ? [[id, one]] : [])) });
  try {
    writeFileSync(`${file}.part`, JSON.stringify({ day: today.day, ...kept(today), ...(before && { before: { ...kept(before), until: before.until } }) }), { mode: 0o600 });
    renameSync(`${file}.part`, file);
  } catch (error) {
    console.error(`Could not write ${file}, so a restart cuts the visits that are open: ${String(error)}`);
  }
}
/** Every few seconds, and when Vigie stops. */
export function keepVisits(now = Date.now()) {
  if (!today && !existsSync(file)) return;
  dayOf(now);
  if (!isSaved) save(now);
}
/** For the tests: what a restart forgets, and all of it. */
export const restarted = () => void ([today, before, isSaved] = [undefined, undefined, true]);
export const forgotten = () => { restarted(); rmSync(file, { force: true }); };

/** Somebody who sends, and the visit that is open for them. */
export function visitor({ id: project }: OfProject, who: Who, now = Date.now(), /** The visit, when whoever sends knows it. */ is?: string) {
  const day = dayOf(now);
  const name = (salt: string) => named(salt, project, ...(is ? ["is", is] : [who?.ip, who?.userAgent]));
  const key = name(day.salt);
  const wasOpen = () => {
    const known = day.open.get(key);
    if (known || !before) return known;
    const old = before.open.get(name(before.salt));
    return old && now - old.heard <= PAUSE ? old : undefined;
  };
  const open = (one: Open) => {
    // Put last again, so that the first are those that were silent longest.
    day.open.delete(key);
    day.open.set(key, one);
    if (day.open.size > MOST) day.open.delete(day.open.keys().next().value!);
    isSaved = false;
    return one;
  };
  return {
    /** Somebody did something: from `time`, and until `until` when it lasted. */
    did(time: number, until = time): Open {
      const known = wasOpen();
      const goesOn = known && (is || time - known.heard <= PAUSE);
      const one = goesOn ? known : { visit: is ?? random(), began: time, heard: time };
      one.heard = Math.max(one.heard, Math.min(until, now));
      return open(one);
    },
    /** The page did something by itself: that is of the visit they left it in, however long ago. */
    of: (time: number): Open => wasOpen() ?? open({ visit: is ?? random(), began: time, heard: time }),
  };
}
/** Each browser of the day is in memory, with its page. */
const LONGEST = 300;
/** They are on another page. What a page says when it is left can come before or after what it said when it opened. */
export function arrived(one: Open, place: Place, page: string, since: number) {
  if (since <= (one.left ?? 0) + SAME || since < (one.since ?? 0)) return;
  Object.assign(one, { place, page: page.slice(0, LONGEST), since });
}
export function left(one: Open, place: Place, since: number) {
  one.left = Math.max(one.left ?? 0, since);
  one.place = place;
  if (one.since !== undefined && one.since <= since + SAME) one.page = one.since = undefined;
}

export type Here = { visit: string; service: string; began: number; /** Whom the app said is signed in. */ user?: string; /** The page they are on. None: they closed it, or look elsewhere. */ page?: string; since?: number };
/** Who did something in the last five minutes. The page they are on is told by nothing that is stored: it says so when it is left. */
export function whoIsHere(at: { project: string; environment: string; services: readonly string[] }, now = Date.now()): Here[] {
  dayOf(now);
  return [today, before].flatMap((day) => [...(day?.open.values() ?? [])]).flatMap(({ visit, began, heard, place, page, since, user }) =>
    place && now - heard <= NOW && place.project === at.project && place.environment === at.environment && (!at.services.length || at.services.includes(place.service))
      ? [{ visit, service: place.service, began, page, since, user }] : []);
}

// ── One address for everybody ────────────────────────────────────────────────────────────────────────────────────────

/** Browsers from one address before it says anything. An office has as many, and then it is just as true. */
const [FEW, MANY] = [2, 5];
const frontOf = ({ project, environment, service }: Place) => `${project}\n${environment}\n${service}`;
export function cameBy(place: Place, who: Who, now = Date.now()) {
  if (!who?.ip) return;
  const { salt, fronts } = dayOf(now);
  const [address, key] = [named(salt, who.ip), frontOf(place)];
  const front = fronts.get(key) ?? { address, differ: false, agents: new Set(), behind: true };
  fronts.set(key, front);
  front.differ ||= front.address !== address;
  front.behind &&= who.isBehind === true;
  if (!front.differ && front.agents.size < MANY) front.agents.add(named(salt, who.userAgent));
}
/** Everybody seems to come from the address of a proxy, that Vigie was not told of: then two people with the same browser are one visit. */
export function isOneAddress({ project, environment }: Omit<Place, "service">, services: readonly string[] = [], now = Date.now()) {
  const { fronts } = dayOf(now);
  return [...fronts].some(([key, { differ, behind, agents }]) => {
    const [of, where, service] = key.split("\n");
    return of === project && where === environment && (!services.length || services.includes(service!)) && !differ && agents.size >= (behind ? FEW : MANY);
  });
}
