import { existsSync, readdirSync, readFileSync, statfsSync } from "node:fs";
import { totalmem } from "node:os";
import { join } from "node:path";
import { version } from "../../package.json";
import { heldIn } from "../access/can.ts";
import { administer } from "../access/door.ts";
import { forVigie } from "../access/reading.ts";
import { config } from "../config.ts";
import { ingestStats, onDisk, refusedSoFar, type OnDisk, type Table } from "../ingest/pipeline.ts";
import { ping, query, storeLimit } from "../lib/clickhouse.ts";
import { newerVersion } from "../lib/newest-version.ts";
import { diskFullAt } from "./data-page.ts";
import { type Actor } from "./http.ts";
import { keep } from "./keep.ts";
import { unreadableSecrets } from "./kept-secrets.ts";
import { projectHere } from "./place.ts";
import { definitionFiles } from "./settings.ts";

const MINUTE = 60_000;
const MINUTES = 24 * 60;
const DAY = MINUTES * MINUTE;

/** How many events came in each minute of the last day, of every project: a span, a line of log and a metric are one each. */
async function arrivals(now: number) {
  const start = Math.floor(now / MINUTE) * MINUTE - (MINUTES - 1) * MINUTE;
  const times = [["spans", "Timestamp"], ["logs", "Timestamp"], ["metrics_gauge", "TimeUnix"], ["metrics_sum", "TimeUnix"], ["metrics_histogram", "TimeUnix"]];
  const each = times.map(([table, time]) => `SELECT intDiv(toUnixTimestamp(${time}) - {start:Int64}, 60) AS minute, count() AS n FROM ${table} WHERE ${time} >= toDateTime({start:Int64}) AND ${time} < toDateTime({start:Int64}) + INTERVAL 1 DAY GROUP BY minute`);
  const rows = await query<{ minute: number; n: number }>(`SELECT minute, sum(n) AS n FROM (${each.join(" UNION ALL ")}) GROUP BY minute`, { params: { start: start / 1000 } });
  const values = Array.from({ length: MINUTES }, () => 0);
  for (const { minute, n } of rows) values[minute] = Number(n);
  // The minute that runs is not over, and what was sent in the one before may still be on its way.
  const whole = values.slice(-7, -2);
  return { start, step: MINUTE, values: values.slice(0, -1), perMinute: Math.round(whole.reduce((sum, n) => sum + n, 0) / whole.length) };
}

function lastMinute(arrived: Awaited<ReturnType<typeof arrivals>> | null) {
  const nth = arrived ? arrived.values.findLastIndex((n) => n > 0) : -1;
  return nth < 0 ? null : arrived!.start + nth * MINUTE;
}

type Size = { used: number; of: number };
async function store() {
  const [[said], [disk]] = await Promise.all([
    query<{ version: string; up: number; memory: number }>("SELECT version() AS version, uptime() AS up, (SELECT value FROM system.metrics WHERE metric = 'MemoryTracking') AS memory"),
    query<{ total: number; free: number }>("SELECT sum(total_space) AS total, sum(free_space) AS free FROM system.disks"),
  ]);
  return { version: said!.version, since: Date.now() - Number(said!.up) * 1000, memory: { used: Math.max(0, Number(said!.memory)), of: storeLimit() }, disk: { used: Number(disk!.total) - Number(disk!.free), of: Number(disk!.total) } };
}
/** From here on a disk has too little room left, and what fills it is read. */
const TIGHT = 0.9;
const isTight = ({ used, of }: Size) => used >= of * TIGHT;

/** What the container may use, or the machine when nothing limits it. */
function memoryHere(): Size {
  let given = Infinity;
  try {
    given = Number(readFileSync("/sys/fs/cgroup/memory.max", "utf8")) || Infinity;
  } catch {}
  return { used: process.memoryUsage.rss(), of: Math.min(given, totalmem()) };
}
/** What is kept free for the system is not free for Vigie. */
function diskHere(): Size {
  const { blocks, bavail, bsize } = statfsSync(config.dataDir);
  return { used: (blocks - bavail) * bsize, of: blocks * bsize };
}
/** The two folders are usually on one disk, which then counts once. Kept, for when the store cannot say. */
let isOneDisk = true;
function disksOf(store: Size | undefined, vigie: Size) {
  if (store) isOneDisk = Math.abs(store.of - vigie.of) < store.of / 100;
  if (isOneDisk) return [{ of: "both" as const, size: vigie }];
  return [...(store ? [{ of: "store" as const, size: store }] : []), { of: "vigie" as const, size: vigie }];
}

/** How long until the first of them has no place left, at the pace it filled up. null while that says nothing yet. */
export function fullIn(waiting: readonly OnDisk[], now: number) {
  const left = waiting.flatMap(({ bytes, most, since }) => (now - since < MINUTE ? [] : [((most - bytes) / bytes) * (now - since)]));
  return left.length ? Math.max(0, Math.min(...left)) : null;
}

export type Kind = "traces" | "logs" | "metrics" | "visits";
const KIND: Record<Table, Kind> = { spans: "traces", logs: "logs", switch_changes: "logs", metrics_gauge: "metrics", metrics_sum: "metrics", metrics_histogram: "metrics", visits: "visits", bots: "visits" };
export type Why = "number" | "long" | "type" | "days" | "unreadable";
/** By the numbers of ClickHouse. */
const WHY: Record<number, Why> = { 69: "number", 72: "number", 321: "number", 407: "number", 131: "long", 44: "type", 53: "type", 70: "type", 252: "days" };
async function refusals(now: number) {
  const found = (await refusedSoFar(now)).map(({ table, code, n, last }) => ({ kind: KIND[table], why: WHY[code ?? 0] ?? ("unreadable" as const), n, last }));
  return [...Map.groupBy(found, ({ kind, why }) => `${kind} ${why}`).values()].map((all) => ({ ...all[0]!, n: all.reduce((sum, { n }) => sum + n, 0), last: Math.max(...all.map(({ last }) => last)) }));
}

const BACKUPS = join(config.dataDir, "backups");
/** They are made each day: see "Back up and restore" in the docs. Half a day more, and one was missed. */
const BACKUP_LASTS = 1.5 * DAY;
/** When `vigie backup` last ran to its end. The copies an upgrade makes for itself are not that. */
function lastBackup() {
  try {
    const days = readdirSync(BACKUPS).flatMap((name) => {
      const [, day, h, m, s] = /^(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)/.exec(name) ?? [];
      // The last file it writes.
      return day && existsSync(join(BACKUPS, name, "auth.db")) ? [Date.parse(`${day}T${h}:${m}:${s}Z`)] : [];
    });
    return days.length ? Math.max(...days) : null;
  } catch {
    return null;
  }
}

/** Vigie itself: whether it keeps what arrives, how much room is left, and what needs a hand. It answers without the store too, since that is when somebody looks. */
export async function serverPage(actor: Actor, now = Date.now()) {
  administer(actor.access, "system:read");
  const isThere = await ping();
  const asked = <T>(name: string, lasts: number, read: () => Promise<T>) => (isThere ? forVigie(() => keep(name, lasts, read)).catch(() => null) : null);
  const [arrived, itself, refused, unreadable] = await Promise.all([
    asked("server arrivals", 30_000, () => arrivals(now)),
    asked("server store", 5_000, store),
    keep("server refused", 30_000, () => refusals(now)),
    unreadableSecrets(),
  ]);
  const waiting = onDisk();
  const last = lastBackup();
  const disks = await Promise.all(disksOf(itself?.disk, diskHere()).map(async ({ of, size }) => {
    const tight = isTight(size);
    // Only events have a pace that is known, and they are on the disk of the store.
    const full = tight && of !== "vigie" ? await asked("server disk", 5 * MINUTE, () => diskFullAt(size.of - size.used, now)) : null;
    return { of, size, tight, fullAt: full };
  }));
  return {
    /** away: it does not answer. busy: it does, and has no place for these questions. */
    store: !isThere ? ("away" as const) : itself ? ("there" as const) : ("busy" as const),
    // Since a restart nothing may have come: then the last minute that had something.
    lastEventAt: ingestStats.lastEventAt || lastMinute(arrived),
    arrived,
    waiting: waiting.length ? { rows: waiting.reduce((sum, { rows }) => sum + rows, 0), since: Math.min(...waiting.map(({ since }) => since)), /** Of the kind that has least room left. */ part: Math.max(...waiting.map(({ bytes, most }) => bytes / most)), fullIn: isThere ? null : fullIn(waiting, now) } : null,
    refused,
    room: {
      store: itself && itself.memory.of > 0 ? itself.memory : null,
      vigie: memoryHere(),
      disks,
      folder: config.dataDir,
    },
    runs: { vigie: { version, newer: newerVersion(), since: now - process.uptime() * 1000 }, store: itself && { version: itself.version, since: itself.since } },
    backup: { last, late: last === null ? config.mode === "server" : now - last > BACKUP_LASTS, folder: BACKUPS },
    /** What `vigie doctor` says too. */
    broken: { definitions: definitionFiles().failed, secrets: unreadable.map(({ kind, name }) => ({ kind, name })) },
    mode: config.mode,
    mayStore: heldIn(actor.access, projectHere()).includes("project:manage"),
  };
}
