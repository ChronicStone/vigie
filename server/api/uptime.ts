import { isIP } from "node:net";
import { connect } from "node:tls";
import type { GoodAnswer } from "../../sdk/v1.ts";
import { config } from "../config.ts";
import { keepChecks } from "../checked.ts";
import { syncCodeAlerts } from "../alerts.ts";
import { checkAddressLive, checkMonitorUrl, fetchChecked, mayUsePrivateAddress, resolveChecked } from "../lib/checked-url.ts";
import { forgetAddress, type Found, foundOf, goodOf, type Monitor, pairAddresses } from "../state/addresses.ts";
import { audit } from "../state/audit.ts";
import { db } from "../state/db.ts";
import { readable } from "../state/readable.ts";
import { HttpError, type Actor } from "./http.ts";
import { toChange, toCreate } from "./place.ts";

const DAY = 86_400_000;
const MINUTE = 60_000;
/** One failed check is often a blip. Two in a row is an outage, for the status page. */
const FAILS_TO_DOWN = 2;
/** An address in code and its alert are one thing: they are written together. */
export const syncCodeMonitors = () => syncCodeAlerts();

const PATIENCE = 10_000;
const MOST_READ = 2_000_000;
async function holds(response: Response, text: string) {
  const decoder = new TextDecoder();
  let read = "";
  for await (const part of response.body ?? []) {
    read += decoder.decode(part as Uint8Array, { stream: true });
    if (read.includes(text)) return true;
    if (read.length > MOST_READ) return false;
  }
  return false;
}
/** Days before the certificate of this host ends. Nothing when it could not be read. Connects to the already-validated IP. */
const certificateDays = async (url: URL, addresses: readonly { address: string }[]) => {
  // One of them may be dead, such as IPv6 where there is none.
  for (const { address } of addresses.slice(0, 3)) {
    const days = await certificateAt(url, address);
    if (days !== null) return days;
  }
  return undefined;
};
const certificateAt = ({ hostname, port }: URL, address: string) =>
  new Promise<number | null>((resolve) => {
    const bare = hostname.replace(/^\[|\]$/g, "");
    const socket = connect({ host: address, port: Number(port) || 443, ...(isIP(bare) === 0 && { servername: bare }), rejectUnauthorized: false }, () => {
      const ends = Date.parse(socket.getPeerCertificate().valid_to);
      socket.destroy();
      resolve(Number.isNaN(ends) ? null : Math.floor((ends - Date.now()) / DAY));
    });
    socket.setTimeout(PATIENCE / 2, () => { socket.destroy(); resolve(null); });
    socket.on("error", () => resolve(null));
  });

export type Asked = Found & { ok: boolean };
/** Asks once, and holds the answer against what a good one is. */
export async function probe({ url, good, allowPrivate = false }: { url: string; good: GoodAnswer; allowPrivate?: boolean }, now = Date.now()): Promise<Asked> {
  const started = performance.now();
  const took = () => Math.round(performance.now() - started);
  try {
    const resolved = await resolveChecked(url, { allowPrivate });
    const target = resolved.url;
    const response = await fetchChecked(target.toString(), { allowPrivate, resolved, signal: AbortSignal.timeout(PATIENCE), headers: { "user-agent": "Vigie uptime" } });
    const ms = took();
    const page = good.contains ? await holds(response, good.contains) : undefined;
    await response.body?.cancel().catch(() => {});
    const certificate = good.certificate && target.protocol === "https:" ? await certificateDays(target, resolved.addresses) : undefined;
    const error =
      (good.status ? response.status !== good.status : response.status >= 400) ? `Answered ${response.status}`
      : good.within && ms > good.within ? `Took ${ms < 1000 ? `${ms} ms` : `${Math.round(ms / 100) / 10} s`}`
      : page === false ? `The page does not say "${good.contains}"`
      : good.certificate && certificate !== undefined && certificate < good.certificate ? (certificate < 0 ? "Its certificate has ended" : `Its certificate ends in ${certificate} days`)
      : null;
    return { at: now, ok: error === null, status: response.status, ms, error, ...(page !== undefined && { page }), ...(certificate !== undefined && { certificate }) };
  } catch (error) {
    if (error instanceof HttpError) return { at: now, ok: false, status: null, ms: took(), error: error.text.replace(/\.$/, "") };
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    return { at: now, ok: false, status: null, ms: took(), error: timedOut ? "No answer in 10 s" : "Could not connect" };
  }
}

/** Before it is saved: what this address answers now. */
export async function tryAddress({ url, good }: { url: string; good: GoodAnswer }, actor: Actor) {
  toCreate(actor, "alerts:write", "monitors");
  const allowPrivate = mayUsePrivateAddress(actor);
  const safe = await checkAddressLive(url, { allowPrivate });
  return probe({ url: safe, good, allowPrivate });
}

/** Keeps what was found. Its alert reads it, and tells people. */
export async function runCheck(monitor: Monitor, now = Date.now()) {
  const { ok, ...result } = await probe({ url: monitor.url, good: goodOf(monitor), allowPrivate: monitor.allow_private === 1 }, now);
  db.query("INSERT OR REPLACE INTO monitor_checks (monitor_id, at, ok, status, ms) VALUES (?, ?, ?, ?, ?)").run(monitor.id, now, ok ? 1 : 0, result.status, result.ms);
  const fails = ok ? 0 : monitor.fails + 1;
  const state = ok ? "up" : fails >= FAILS_TO_DOWN ? "down" : monitor.state === "unknown" ? "unknown" : monitor.state;
  const failingSince = ok ? undefined : (foundOf(monitor)?.failingSince ?? now);
  if (state === "down" && monitor.state !== "down") db.query("INSERT INTO monitor_outages (monitor_id, started, error) VALUES (?, ?, ?)").run(monitor.id, failingSince ?? now, result.error);
  if (state === "up" && monitor.state === "down") db.query("UPDATE monitor_outages SET ended = ? WHERE monitor_id = ? AND ended IS NULL").run(now, monitor.id);
  const found: Found = { ...result, ...(failingSince && { failingSince }) };
  db.query("UPDATE monitors SET state = ?, since = ?, fails = ?, last_checked = ?, last_error = ?, found = ? WHERE id = ?").run(state, state !== monitor.state ? now : monitor.since, fails, now, result.error, JSON.stringify(found), monitor.id);
  return { ...result, ok, state };
}

/** On a laptop, code monitors stay off: running Vigie locally must not probe production every minute. */
export async function runMonitors() {
  syncCodeMonitors();
  const filter = config.mode === "local" ? " AND managed_in = 'app'" : "";
  const now = Date.now();
  // The timer itself is a little early or late.
  const isDue = (row: Monitor) => now - (row.last_checked ?? 0) > (goodOf(row).every ?? 1) * MINUTE - 10_000;
  const rows = db.query<Monitor, []>(`SELECT * FROM monitors WHERE paused = 0${filter}`).all().filter(isDue);
  const checked = await Promise.all(rows.map((row) => runCheck(row).then(({ at, ok, status, ms }) => ({ id: row.id, project: row.project_id, at, ok, status, ms }), (error) => void console.error(`The check of ${row.name} did not run:`, error))));
  keepChecks(checked.filter((one) => one !== undefined));
  db.query("DELETE FROM monitor_checks WHERE at < ?").run(Date.now() - 90 * DAY);
}

export function uptime() {
  syncCodeMonitors();
  const now = Date.now();
  const today = Math.floor(now / DAY);
  const rows = readable().query<Monitor, []>("SELECT * FROM monitors ORDER BY state = 'down' DESC, name").all().map((monitor) => {
    const byDay = new Map(readable().query<{ day: number; n: number; good: number }, [string, number]>("SELECT at / 86400000 AS day, count() AS n, sum(ok) AS good FROM monitor_checks WHERE monitor_id = ? AND at >= ? GROUP BY day").all(monitor.id, now - 90 * DAY).map((r) => [Math.floor(r.day), r]));
    const days = Array.from({ length: 90 }, (_, index) => {
      const day = today - 89 + index;
      const row = byDay.get(day);
      return { at: day * DAY, share: row ? (row.good / row.n) * 100 : null };
    });
    const since = (from: number) => readable().query<{ n: number; good: number | null; ms: number | null }, [string, number]>("SELECT count() AS n, sum(ok) AS good, avg(CASE WHEN ok = 1 THEN ms END) AS ms FROM monitor_checks WHERE monitor_id = ? AND at >= ?").get(monitor.id, from)!;
    const month = since(now - 30 * DAY);
    const day = since(now - DAY);
    return { ...monitor, running: !monitor.paused && (config.mode !== "local" || monitor.managed_in === "app"), days, uptime30d: month.n ? ((month.good ?? 0) / month.n) * 100 : null, avgMs: day.ms };
  });
  const outages = readable().query<{ id: number; monitor_id: string; name: string; started: number; ended: number | null; error: string | null }, []>("SELECT o.id, o.monitor_id, m.name, o.started, o.ended, o.error FROM monitor_outages o JOIN monitors m ON m.id = o.monitor_id ORDER BY o.started DESC LIMIT 200").all();
  return { rows, outages, mode: config.mode };
}

/** An address and its alert. */
export function createMonitor(input: { name: string; url: string; expect?: number | null }, actor: Actor) {
  if (!input.name.trim()) throw new HttpError(400, "An alert needs a name.");
  const project = toCreate(actor, "alerts:write", "monitors");
  const allowPrivate = mayUsePrivateAddress(actor);
  const id = crypto.randomUUID();
  db.query("INSERT INTO monitors (id, project_id, name, url, expect, managed_in, allow_private) VALUES (?, ?, ?, ?, ?, 'app', ?)").run(id, project, input.name.trim(), checkMonitorUrl(input.url, allowPrivate), input.expect ?? null, allowPrivate ? 1 : 0);
  pairAddresses();
  audit(actor, "Started checking an address", { target: { type: "monitor", id, name: input.name.trim() }, permission: "alerts:write", at: { project } });
  return { id };
}

export function deleteMonitor(id: string, actor: Actor) {
  const monitor = toChange<Monitor>(actor, "alerts:write", "monitors", id);
  if (monitor.managed_in === "code") throw new HttpError(409, "This address is written in code. Remove it from the file.");
  db.query("DELETE FROM alerts WHERE json_extract(rule, '$.when.source') = 'address' AND (id = ?1 OR json_extract(rule, '$.when.monitor') = ?1)").run(id);
  forgetAddress(id);
  audit(actor, "Stopped checking an address", { target: { type: "monitor", id: monitor.id, name: monitor.name }, permission: "alerts:write", at: { project: monitor.project_id } });
  return { ok: true };
}
