import type { AlertRule, AlertWhen, GoodAnswer } from "../../sdk/v1.ts";
import { sameAddress } from "../lib/checked-url.ts";
import { db } from "./db.ts";
import { readable } from "./readable.ts";

/**
 * Addresses that Vigie asks, and the alert each of them has. The rule of the alert says what to ask and what a good answer is;
 * a row of `monitors` keeps what was found. An address written in code is the other way round: its row says, and its alert follows.
 */
export type Address = Extract<AlertWhen, { source: "address" }>;
export type Found = { at: number; status: number | null; ms: number; error: string | null; /** Whether the page held the text. */ page?: boolean; /** Days before its certificate ends. */ certificate?: number; /** The first answer that was not good, when the last one was not. */ failingSince?: number };
export type Monitor = { id: string; project_id: string; name: string; url: string; expect: number | null; managed_in: string; paused: number; state: string; since: number | null; fails: number; last_checked: number | null; last_error: string | null; good: string; found: string; allow_private: number };

const MINUTE = 60_000;
/** Without an answer for this long, or a bad one, it fires. */
const HOLD = 2;
/** One failed check is often a blip. Two in a row is an outage, for the alert and for the status page. */
export const FAILS_TO_DOWN = 2;
/** An alert says what is wrong, the address only has a name: a status page shows it. */
export const SILENT = / does not answer$/;
type Kept = GoodAnswer & { every?: number };
export const goodOf = ({ good, expect }: Pick<Monitor, "good" | "expect">): Kept => ({ ...(expect && { status: expect }), ...(JSON.parse(good) as Kept) });
export const foundOf = ({ found }: Pick<Monitor, "found">): Found | null => { const last = JSON.parse(found) as Partial<Found>; return last.at ? (last as Found) : null; };
const whenOf = (monitor: Monitor): Address => { const { every, ...good } = goodOf(monitor); return { source: "address", url: monitor.url, monitor: monitor.id, ...(every && { every }), ...(Object.keys(good).length > 0 && { good }) }; };

type AlertOf = { id: string; project_id: string; name: string; rule: string; managed_in: string; paused: number };
const watching = () => db.query<AlertOf, []>("SELECT id, project_id, name, rule, managed_in, paused FROM alerts WHERE json_extract(rule, '$.when.source') = 'address'").all().map((alert) => ({ ...alert, rule: JSON.parse(alert.rule) as AlertRule & { when: Address } }));

/** An address that is written in code, and what a good answer of it is. */
export type InCode = { id: string; project: string; name: string; url: string; expect?: number; good: Kept; allowPrivate?: boolean };
/** The addresses of the code, as they are now. One that may not be called is kept and says so: it must not stop the others. What was found of one that left goes with it. */
export function writeAddresses(addresses: ReadonlyMap<string, InCode>) {
  for (const { id, project, name, url, expect, good, allowPrivate = false } of addresses.values())
    db.query("INSERT INTO monitors (id, project_id, name, url, expect, good, managed_in, allow_private) VALUES (?, ?, ?, ?, ?, ?, 'code', ?) ON CONFLICT(id) DO UPDATE SET project_id = excluded.project_id, name = excluded.name, url = excluded.url, expect = excluded.expect, good = excluded.good, managed_in = 'code', allow_private = excluded.allow_private").run(id, project, name, sameAddress(url), expect ?? null, JSON.stringify(good), allowPrivate ? 1 : 0);
  for (const { id } of db.query<{ id: string }, []>("SELECT id FROM monitors WHERE managed_in = 'code'").all()) if (!addresses.has(id)) forgetAddress(id);
}
/** Vigie made an alert by itself for an address of the code. Now that the code has one, it is that one, with its incidents. */
export function takeOver(id: string) {
  const made = `address-${id}`;
  if (!db.query("SELECT 1 FROM alerts WHERE id = ? AND managed_in = 'app'").get(made)) return;
  db.query("UPDATE incidents SET alert_id = ? WHERE alert_id = ?").run(id, made);
  if (db.query("SELECT 1 FROM alerts WHERE id = ?").get(id)) db.query("DELETE FROM alerts WHERE id = ?").run(made);
  else db.query("UPDATE alerts SET id = ? WHERE id = ?").run(id, made);
}

/** Every address has its alert, and every alert about an address has its row. */
export function pairAddresses() {
  const monitors = new Map(db.query<Monitor, []>("SELECT * FROM monitors").all().map((one) => [one.id, one]));
  const paired = new Set<string>();
  for (const { id, project_id, name, rule, paused } of watching()) {
    const key = rule.when.monitor ?? id;
    const monitor = monitors.get(key);
    paired.add(key);
    if (monitor?.managed_in === "code") {
      const when = whenOf(monitor);
      if (JSON.stringify(when) !== JSON.stringify(rule.when)) db.query("UPDATE alerts SET rule = ? WHERE id = ?").run(JSON.stringify({ ...rule, when }), id);
    } else if (!monitor && rule.when.monitor) {
      // Its address was taken out of the code.
      db.query("DELETE FROM alerts WHERE id = ?").run(id);
      continue;
    } else {
      const { url, every, good } = rule.when;
      const { status = null, ...rest } = good ?? {};
      db.query("INSERT INTO monitors (id, project_id, name, url, expect, good, managed_in, paused) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'app', ?7) ON CONFLICT(id) DO UPDATE SET name = ?3, url = ?4, expect = ?5, good = ?6").run(key, project_id, name.replace(SILENT, ""), url, status, JSON.stringify({ ...rest, ...(every && { every }) }), paused);
    }
    if (monitor && monitor.paused !== paused) db.query("UPDATE monitors SET paused = ? WHERE id = ?").run(paused, key);
  }
  for (const monitor of monitors.values()) {
    if (paired.has(monitor.id)) continue;
    const own = db.query<{ managed_in: string }, [string]>("SELECT managed_in FROM alerts WHERE id = ?").get(monitor.id);
    // The code says what to watch of this address, and that is not whether it answers.
    if (monitor.managed_in === "code" && own?.managed_in === "code") continue;
    const free = !own;
    const rule: AlertRule = { when: whenOf(monitor), above: HOLD, unit: "min", window: "1m" };
    db.query("INSERT OR IGNORE INTO alerts (id, project_id, name, family, rule, managed_in, paused) VALUES (?, ?, ?, 'Address', ?, 'app', ?)").run(monitor.managed_in === "code" || !free ? `address-${monitor.id}` : monitor.id, monitor.project_id, `${monitor.name} does not answer`, JSON.stringify(rule), monitor.paused);
  }
}

export const monitorOf = (alert: string, when: Address) => db.query<Monitor, [string]>("SELECT * FROM monitors WHERE id = ?").get(when.monitor ?? alert);
/** An address this project already watches, as its alert has it. A rule that is only tried may name it, and no one of another project. */
export function watchedIn(project: string, when: AlertWhen): Address | undefined {
  if (when.source !== "address") return undefined;
  const row = db.query<{ id: string; url: string }, [string, string | null, string]>("SELECT id, url FROM monitors WHERE project_id = ?1 AND iif(?2 IS NULL, url = ?3, id = ?2)").get(project, when.monitor ?? null, when.url);
  return row ? { source: "address", url: row.url, ...(when.monitor && { monitor: row.id }) } : undefined;
}
/** What was checked goes with the address. */
export function forgetAddress(id: string) {
  for (const table of ["monitor_checks", "monitor_outages"]) db.query(`DELETE FROM ${table} WHERE monitor_id = ?`).run(id);
  db.query("DELETE FROM monitors WHERE id = ?").run(id);
}

/** Since when the address failed, for an alert that fired at `fired`: earlier, for an alert waits a little. */
export const failedSince = (alert: string, when: AlertWhen, fired: number) =>
  when.source === "address" ? db.query<{ started: number }, [string, number]>("SELECT started FROM monitor_outages WHERE monitor_id = ? AND coalesce(ended, 9e15) >= ? ORDER BY started LIMIT 1").get(when.monitor ?? alert, fired)?.started : undefined;

const tenth = (ms: number) => Math.round((ms / MINUTE) * 10) / 10;
/** For how many minutes no answer was good. Null when nobody has asked lately: that says nothing. One bad answer is 0 until the next one is bad too, however long that one takes to come. */
export function minutesFailing(alert: string, when: Address, now = Date.now()): number | null {
  const monitor = monitorOf(alert, when);
  const found = monitor && foundOf(monitor);
  if (!found || found.at < now - Math.max(5, 3 * (when.every ?? 1)) * MINUTE) return null;
  return found.failingSince && monitor.fails >= FAILS_TO_DOWN ? tenth(now - found.failingSince) : 0;
}

/** The same at each `step` seconds of a period, from each check that was made. */
export function minutesFailingBetween(alert: string, when: Address, { from, to, step }: { from: number; to: number; step: number }): { t: number; v: number }[] {
  const size = step * 1000;
  const points = new Map<number, number>();
  let since: number | null = null;
  // A little before, for one that was already failing.
  for (const { at, ok } of readable().query<{ at: number; ok: number }, [string, number, number]>("SELECT at, ok FROM monitor_checks WHERE monitor_id = ? AND at >= ? AND at <= ? ORDER BY at").iterate(when.monitor ?? alert, from - 60 * MINUTE, to)) {
    since = ok ? null : (since ?? at);
    if (at < from) continue;
    const t = Math.floor(at / size) * size;
    points.set(t, Math.max(points.get(t) ?? 0, since === null ? 0 : tenth(at - since)));
  }
  return [...points].map(([t, v]) => ({ t, v }));
}

type News = { title: string; says: string; recovered: string; times: { label: string; at: number }[] };
/** What to tell people when an address stops answering well. */
export function addressNews(alert: { id: string; name: string }, when: AlertWhen): News | null {
  if (when.source !== "address") return null;
  const monitor = monitorOf(alert.id, when);
  if (!monitor) return null;
  const good = db.query<{ at: number | null }, [string]>("SELECT max(at) AS at FROM monitor_checks WHERE monitor_id = ? AND ok = 1").get(monitor.id)?.at;
  return { title: alert.name, says: `${withoutPassword(monitor.url)}: ${monitor.last_error ?? "no good answer"}. Asked from this Vigie every ${when.every ?? 1} min.`, recovered: `${monitor.name} answers again`, times: good ? [{ label: "Last good answer", at: good }] : [] };
}
/** For whoever reads of an address and does not set it. */
export const withoutPassword = (url: string) => url.replace(/^(\w+:\/\/)[^/?#]*@/, "$1");
export const hostOf = (url: string) => { try { const { host, pathname } = new URL(url); return `${host}${pathname === "/" ? "" : pathname}`; } catch { return url; } };
