import { db } from "./db.ts";

/**
 * When Vigie could hear. An app that says nothing is news only if Vigie was there to hear it, so what kept it from hearing
 * is written down: it was stopped, its machine slept, or it had no room and refused what was sent. A store that is away is
 * not here: what comes meanwhile waits on disk, and is counted once it is stored.
 */
export type Deaf = { from: number; to: number };
/** How often it writes that it still hears. */
export const HEARS_EVERY = 5_000;
/** A restart. What an app sends in one is sent again or is one event of many: a window that is ten times as long goes on being known. */
const SHORT = 60_000;
/** No alert looks further back. */
const KEPT = 100 * 86_400_000;

const HEARD = "heard_until";
const until = () => { const row = db.query<{ value: string }, [string]>("SELECT value FROM settings WHERE key = ?").get(HEARD); return row ? Number(row.value) : undefined; };
const write = (from: number, to: number) => {
  // One that goes on is one line.
  const goesOn = db.query("UPDATE deaf SET until = ? WHERE since = (SELECT max(since) FROM deaf) AND until >= ?").run(to, from - 2 * HEARS_EVERY).changes > 0;
  if (!goesOn) db.query("INSERT INTO deaf (since, until) VALUES (?, ?) ON CONFLICT(since) DO UPDATE SET until = excluded.until").run(from, to);
};

/** It hears, at its start and every few seconds after. Since the last time this was said it may not have. Only a note: a disk with no room for it stops nothing. */
export function hears(now = Date.now()) {
  try {
    const last = until();
    // Before its first start there was nothing to hear with.
    if (last === undefined) write(0, now);
    else if (now - last > 2 * HEARS_EVERY) write(last, now);
    db.query("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(HEARD, String(now));
    db.query("DELETE FROM deaf WHERE until < ?").run(now - KEPT);
  } catch (error) {
    console.error(`That Vigie hears could not be written down: ${String(error)}`);
  }
}

const refusing = new Map<string, number>();
const saidAt = new Map<string, number>();
/** It refused what an app sent, for want of room of this kind. It is deaf from then on until it takes one again: an app that sends once a minute is refused once. */
export function refuses(room: string, now = Date.now()) {
  const since = refusing.get(room) ?? now;
  refusing.set(room, since);
  // Under load it refuses thousands in a second.
  if (now - (saidAt.get(room) ?? 0) < 1000) return;
  saidAt.set(room, now);
  write(since, now);
}
/** There is room again. */
export function takes(room: string, now = Date.now()) {
  const since = refusing.get(room);
  if (since === undefined) return;
  refusing.delete(room);
  saidAt.delete(room);
  write(since, now);
}

/** The last time in this period that Vigie could not hear, when it was long enough to change what the period says. */
export const deafIn = (from: number, to: number): Deaf | null =>
  db.query<Deaf, [number, number, number]>("SELECT since AS \"from\", until AS \"to\" FROM deaf WHERE until > ? AND since < ? AND until - since > ? ORDER BY until DESC LIMIT 1").get(from, to, Math.min(SHORT, (to - from) / 10));

const AT = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
/** "26 Dec 17:36 UTC". `after`: a moment that was just said, whose day is not said twice. */
export const said = (at: number, after?: number) => `${after !== undefined && AT.format(after) === AT.format(at) ? "" : `${AT.format(at)} `}${new Date(at).toISOString().slice(11, 16)} UTC`;
