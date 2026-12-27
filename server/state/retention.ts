import { forVigie } from "../access/reading.ts";
import { type Retention } from "../access/store.ts";
import { exec, query } from "../lib/clickhouse.ts";
import { authDb } from "./auth-db.ts";
import { db } from "./db.ts";
import { type TELEMETRY_TABLES } from "./telemetry-tables.ts";

type Table = (typeof TELEMETRY_TABLES)[number];
export type Kind = keyof Retention;

/** Which of a project's four numbers a table follows, and the column that says how old a row is. */
export const KEPT: Record<Table, { as: Kind; by: string }> = {
  spans: { as: "traces", by: "Timestamp" },
  trace_index: { as: "traces", by: "Day" },
  run_events: { as: "traces", by: "Timestamp" },
  metrics_gauge: { as: "metrics", by: "TimeUnix" },
  metrics_sum: { as: "metrics", by: "TimeUnix" },
  metrics_histogram: { as: "metrics", by: "TimeUnix" },
  metrics_sum_1h: { as: "metrics", by: "Hour" },
  metrics_histogram_1h: { as: "metrics", by: "Hour" },
  logs: { as: "logs", by: "Timestamp" },
  flow_lines: { as: "logs", by: "Timestamp" },
  flow_days: { as: "logs", by: "Day" },
  visits: { as: "logs", by: "Day" },
  bots: { as: "logs", by: "Hour" },
  req_1m: { as: "summaries", by: "Minute" },
  task_1m: { as: "summaries", by: "Minute" },
  query_1m: { as: "summaries", by: "Minute" },
  edges_5m: { as: "summaries", by: "Bucket" },
  task_mirror: { as: "summaries", by: "CreatedAt" },
  switch_changes: { as: "summaries", by: "CreatedAt" },
};
const TABLES = Object.entries(KEPT) as [Table, (typeof KEPT)[Table]][];

const text = (value: string) => `'${value.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`;

/** How a table lets go of old rows: after some days, or by a rule someone wrote on it by hand, which is theirs. */
type Expiry = { after: string; days: number } | "by hand";
const expiryOf = (engine: string): Expiry => {
  const rule = engine.match(/ TTL (.+?)(?: SETTINGS .*)?$/s)?.[1];
  const [, after, days] = rule?.match(/^((?:\w+\()?\w+\)?) \+ toIntervalDay\((\d+)\)$/) ?? [];
  return after ? { after, days: Number(days) } : "by hand";
};
async function expiries() {
  const rows = await query<{ name: string; engine: string }>("SELECT name, engine_full AS engine FROM system.tables WHERE database = currentDatabase()");
  return new Map(rows.map(({ name, engine }) => [name, expiryOf(engine)]));
}

const projects = () => authDb.query<{ id: string; dataKey: string; retention: string }, []>("SELECT id, data_key AS dataKey, retention FROM project").all().map((row) => ({ ...row, retention: JSON.parse(row.retention) as Retention }));

/** How long the tables keep each kind: as long as the project that keeps it longest. */
export function longestKept(): Retention {
  const each = projects().map(({ retention }) => retention);
  const longest = (kind: Kind) => Math.max(...each.map((days) => days[kind]));
  return { traces: longest("traces"), metrics: longest("metrics"), logs: longest("logs"), summaries: longest("summaries") };
}

const READ = "retention-read-from-tables";
/**
 * Tables whose days nobody chose. `run_events` and the hours of metrics were made by the upgrade itself. The index of
 * traces still at the days it was born with was forgotten by its owner: it is of no use without its spans.
 */
const nobodyChose = (table: Table, days: number) => ["run_events", "flow_lines", "flow_days", "visits", "bots"].includes(table) || table.endsWith("_1h") || (table === "trace_index" && days === 30);
/**
 * Before Vigie 2, the days were on the tables only, and an owner could change them there. The first time, they are read
 * from there: starting from numbers of our own would delete what that owner chose to keep, or keep what they chose to forget.
 */
export async function readFromTables() {
  if (db.query("SELECT 1 FROM settings WHERE key = ?").get(READ)) return;
  const now = await expiries();
  const longest: Partial<Retention> = {};
  for (const [table, { as }] of TABLES) {
    const expiry = now.get(table);
    if (expiry && expiry !== "by hand" && !nobodyChose(table, expiry.days)) longest[as] = Math.max(longest[as] ?? 0, expiry.days);
  }
  authDb.transaction(() => {
    for (const { id, retention } of projects()) authDb.query("UPDATE project SET retention = ? WHERE id = ?").run(JSON.stringify({ ...retention, ...longest }), id);
  })();
  db.query("INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)").run(READ, new Date().toISOString());
}

/** Lets go of what is too old. A table expires by itself after its longest project; the others' rows are deleted from it. */
export const letGo = () =>
  forVigie(async () => {
    await readFromTables();
    const now = await expiries();
    const all = projects();
    const kept = longestKept();
    for (const [table, { as, by }] of TABLES) {
      const expiry = now.get(table);
      if (!expiry || expiry === "by hand") continue;
      const longest = kept[as];
      // Only the dates each part carries are worked out again, not its rows.
      if (longest !== expiry.days) {
        await exec(`ALTER TABLE ${table} MODIFY SETTING materialize_ttl_recalculate_only = 1`);
        await exec(`ALTER TABLE ${table} MODIFY TTL ${expiry.after} + INTERVAL ${longest} DAY`);
      }

      const shorter = all.filter(({ retention }) => retention[as] < longest);
      if (!shorter.length) continue;
      const old = shorter.map(({ dataKey, retention }) => `(Project = ${text(dataKey)} AND toDate(${by}) < today() - ${retention[as]})`).join(" OR ");
      const [found] = await query<{ rows: number; busy: number }>(`SELECT (SELECT count() FROM ${table} WHERE ${old}) AS rows, (SELECT count() FROM system.mutations WHERE database = currentDatabase() AND table = '${table}' AND NOT is_done) AS busy`, { timeout: 60 });
      // The parts of a day are written again without these rows. The one before may still be at it.
      if (found!.rows && !found!.busy) await exec(`ALTER TABLE ${table} DELETE WHERE ${old}`);
    }
  });

export type Stored = { kind: Kind; /** What a day takes on disk, from the last seven whole days. */ bytesPerDay: number; bytes: number; first: string | null; byHand: boolean };
/** What one project holds of each kind. A table does not count bytes per project, so they are shared out by rows. */
export const storedBy = (dataKey: string) =>
  forVigie(async () => {
    const rule = await expiries();
    const kinds = new Map<Kind, Stored>();
    const [parts, rows] = await Promise.all([
      query<{ name: Table; bytesPerRow: number }>("SELECT table AS name, sum(bytes_on_disk) / sum(rows) AS bytesPerRow FROM system.parts WHERE active AND rows > 0 AND database = currentDatabase() GROUP BY table"),
      query<{ name: Table; rows: number; recent: number; first: string }>(
        TABLES.map(([table, { by }]) => `SELECT '${table}' AS name, count() AS rows, countIf(toDate(${by}) >= today() - 7 AND toDate(${by}) < today()) AS recent, toString(min(toDate(${by}))) AS first FROM ${table} WHERE Project = {project:String}`).join(" UNION ALL "),
        { params: { project: dataKey }, timeout: 30 },
      ),
    ]);
    for (const [table, { as }] of TABLES) {
      const each = rows.find(({ name }) => name === table);
      const perRow = parts.find(({ name }) => name === table)?.bytesPerRow ?? 0;
      const sum = kinds.get(as) ?? { kind: as, bytesPerDay: 0, bytes: 0, first: null, byHand: false };
      kinds.set(as, sum);
      sum.byHand ||= rule.get(table) === "by hand";
      if (!each?.rows) continue;
      sum.bytes += each.rows * perRow;
      sum.bytesPerDay += (each.recent * perRow) / 7;
      if (!sum.first || each.first < sum.first) sum.first = each.first;
    }
    return [...kinds.values()];
  });
