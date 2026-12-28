import { can } from "../access/can.ts";
import type { Doer } from "../access/types.ts";
import { readOnly } from "../lib/appdb.ts";
import { query } from "../lib/clickhouse.ts";
import { opensRows } from "./app-rows.ts";
import { minuteWhere, previousMinutes } from "./backend.ts";
import { dbLinks, dbStructure } from "./database.ts";
import { bucketOf, bucketTimes, dt, HttpError, MS, scopeOf, scopeParams, type ScopeInput, where } from "./http.ts";
import { APPLICATION } from "./place.ts";
import { heardWhole, linedOn, minutesOf } from "./routes.ts";
import { askersOf, statementList } from "./statements.ts";

type Size = { name: string; rows: number; bytes: number };
/** Every table of the application, with its size: also those that no query touched. null when they cannot be read. */
export async function tableSizes({ env }: { env: string }, by: Doer): Promise<Size[] | null> {
  if (!opensRows(env, by)) return null;
  return readOnly<Size>(
    `SELECT c.relname AS name, GREATEST(c.reltuples, s.n_live_tup, 0)::float8 AS rows, pg_total_relation_size(c.oid)::float8 AS bytes FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid
     WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm') AND NOT c.relispartition ORDER BY bytes DESC LIMIT 5000`,
    [],
    3000,
  );
}

type IndexUse = { name: string; bytes: number; reads: number; must: boolean };
/** What Postgres knows of a table without reading it. */
async function aboutTable(table: string, by: Doer) {
  const [[size], uses, { columns, indexes }, links] = await Promise.all([
    readOnly<{ rows: number; bytes: number; indexed: number }>(
      `SELECT GREATEST(c.reltuples, s.n_live_tup, 0)::float8 AS rows, pg_total_relation_size(c.oid)::float8 AS bytes, pg_indexes_size(c.oid)::float8 AS indexed FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid WHERE n.nspname = 'public' AND c.relname = $1`,
      [table],
      3000,
    ),
    readOnly<IndexUse>(
      `SELECT s.indexrelname AS name, pg_relation_size(s.indexrelid)::float8 AS bytes, s.idx_scan::float8 AS reads, i.indisunique AS must FROM pg_stat_user_indexes s JOIN pg_index i ON i.indexrelid = s.indexrelid WHERE s.schemaname = 'public' AND s.relname = $1`,
      [table],
      3000,
    ),
    dbStructure({ source: "pg", table }, by),
    dbLinks({ source: "pg", table }, by),
  ]);
  const used = new Map(uses.map((one) => [one.name, one]));
  return {
    rows: size?.rows ?? 0,
    bytes: size?.bytes ?? 0,
    indexed: size?.indexed ?? 0,
    columns,
    // An index that keeps values unique does its work without being read.
    indexes: indexes.map(({ name, columns, note }) => ({ name, columns, note, bytes: used.get(name)?.bytes ?? null, reads: used.get(name)?.reads ?? null, idle: used.get(name)?.reads === 0 && !used.get(name)?.must })).toSorted((a, b) => (b.reads ?? 0) - (a.reads ?? 0)),
    links,
  };
}
export type AboutTable = Awaited<ReturnType<typeof aboutTable>>;

/** One table: the queries on it in this period and who runs them, and what the database says about it when it can be asked. */
export async function tablePage(input: ScopeInput & { table: string }, by: Doer) {
  const scope = scopeOf(input, 60);
  const open = opensRows(input.env, by);
  // The queries come from telemetry: they are shown when the database itself does not answer.
  let away: HttpError | null = null;
  const [list, about] = await Promise.all([
    statementList(input),
    open ? aboutTable(input.table, by).catch((error: unknown) => {
      if (!(error instanceof HttpError) || (error.status !== 404 && error.status !== 503)) throw error;
      if (error.status === 503) away = error;
      return null;
    }) : null,
  ]);
  const queries = list.rows.filter(({ table }) => table === input.table);
  if (!queries.length && away) throw away;
  if (!queries.length && !about) throw new HttpError(404, `No query on ${input.table} in this period.`);
  const hashes = (reads: boolean) => queries.filter((one) => one.reads === reads).map(({ hash }) => hash);
  const minutes = minutesOf(scope);
  const params = { ...scopeParams(scope), prevFrom: dt(scope.from - (scope.to - scope.from)), reads: hashes(true), writes: hashes(false), all: queries.map(({ hash }) => hash) };
  const isOne = (which: "reads" | "writes" | "all") => `has({${which}:Array(String)}, toString(Hash))`;
  const DID = `sumIf(Calls, ${isOne("reads")}) AS reads, sumIf(Calls, ${isOne("writes")}) AS writes, sumIf(Duration, ${isOne("all")}) / greatest(sum(Duration), 0.001) AS share`;
  type Did = { reads: number; writes: number; share: number };
  const [series, [before], [seen], callers] = queries.length
    ? await Promise.all([
      query<Did & { t: number }>(`SELECT ${bucketOf("Minute")} AS t, ${DID} FROM query_1m WHERE ${minuteWhere(scope)} GROUP BY t`, { params }),
      query<Did & { first: number }>(`SELECT ${MS("min(Minute)")} AS first, ${DID} FROM query_1m WHERE ${previousMinutes(scope)}`, { params }),
      query<{ last: number }>(`SELECT ${MS(`maxIf(Minute, ${isOne("all")})`)} AS last FROM query_1m WHERE ${minuteWhere(scope)}`, { params }),
      askersOf(scope, `${where(scope)} AND DbStatement != '' AND DbStatementHash IN (SELECT toUInt64(arrayJoin({all:Array(String)})))`, queries.reduce((all, { perMinute }) => all + perMinute * minutes, 0), params),
    ])
    : [[], [], [], []];
  const slots = bucketTimes(scope);
  const lined = linedOn(slots);
  const sum = (reads: boolean) => queries.reduce((all, one) => all + (one.reads === reads ? one.perMinute : 0), 0);
  return {
    name: input.table,
    engine: list.engine,
    queries,
    reads: sum(true),
    writes: sum(false),
    share: queries.reduce((all, { share }) => all + share, 0),
    /** Only when something was heard all along the period before. */
    previous: before && heardWhole(before.first, scope) ? { reads: before.reads / minutes, writes: before.writes / minutes, share: before.share } : null,
    /** The minute of the last query on it. */
    last: seen?.last ?? null,
    callers: callers.map(({ job, ...one }) => ({ ...one, job: Boolean(job) })),
    series: { reads: lined(series, (row) => row.reads, 0), writes: lined(series, (row) => row.writes, 0), share: lined(series, (row) => row.share, 0) },
    start: slots[0] ?? scope.from, step: scope.bucket * 1000,
    minutes,
    about,
    /** It could be asked and did not answer: its columns are not known now. */
    away: away !== null,
    /** What this person may do with its rows. */
    may: { rows: about !== null || away !== null, sql: (about !== null || away !== null) && can(by.access, "app-data:sql", APPLICATION) },
  };
}
export type TablePage = Awaited<ReturnType<typeof tablePage>>;
