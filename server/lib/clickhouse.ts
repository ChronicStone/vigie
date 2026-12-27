import { ownNames } from "./own-names.ts";
import { nowAsked } from "../access/asking.ts";
import { ALIAS_SETTINGS, withAliases } from "../access/personal.ts";
import { limits, nowReading } from "../access/reading.ts";
import { config } from "../config.ts";
import { onOwnColumns } from "./own-columns.ts";
import { ReadQueue } from "./read-queue.ts";
import { roomFor, within } from "./store-room.ts";
import { ClickHouseError, logProblem, storeProblem, unanswered } from "./store-problem.ts";

export { ClickHouseError };

const { url, user, password, database, reader } = config.clickhouse;

export type Params = Record<string, string | number | boolean | string[] | number[] | undefined>;

const listOf = (value: string[] | number[]) => `[${value.map((v) => `'${String(v).replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`).join(",")}]`;
/** ClickHouse reads a parameter as it reads a cell of a file, where `\n` is a line break: `App\Jobs\notify` has one. */
const cell = (value: string) => value.replaceAll("\\", "\\\\").replaceAll("\t", "\\t").replaceAll("\n", "\\n").replaceAll("\r", "\\r").replaceAll("\0", "\\0");
function endpoint(settings: Record<string, string | number>, params?: Params, withDatabase = true) {
  const search = new URLSearchParams();
  if (withDatabase) search.set("database", database);
  search.set("session_timezone", "UTC");
  for (const [key, value] of Object.entries(settings)) search.set(key, String(value));
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value !== undefined) search.set(`param_${key}`, Array.isArray(value) ? listOf(value) : cell(String(value)));
  }
  return `${url}/?${search}`;
}

/** The store refuses a parameter over 128 KB, and an address over 1 MB. A list of thousands of ids goes inside the query. */
const LONG = 60_000;
function withLongLists(sql: string, params: Params = {}) {
  const long = Object.entries(params).flatMap(([name, value]) => (Array.isArray(value) && value.length > 500 && listOf(value).length > LONG ? [[name, listOf(value)] as const] : []));
  if (!long.length) return { sql, params };
  const lists = new Map(long);
  return {
    sql: sql.replace(/\{(\w+):([^}]+)\}/g, (asked, name: string, type: string) => (lists.has(name) ? `CAST(${lists.get(name)}, '${type}')` : asked)),
    params: Object.fromEntries(Object.entries(params).filter(([name]) => !lists.has(name))),
    settings: { max_query_size: 16_777_216 },
  };
}

const as = (user: string) => ({ "X-ClickHouse-User": user, "X-ClickHouse-Key": password });
const itself = as(user);
/** Who reads. An account that can do nothing else, once the store has shown that it knows it. */
let reads = itself;
/** Whether Vigie reads with the account made for it. A store from before that account has none, and Vigie then reads as it always did. */
export async function chooseReader(): Promise<boolean> {
  if (!reader) return false;
  const TABLES = `SELECT count() AS n FROM system.tables WHERE database = '${database}' AND NOT is_temporary FORMAT TabSeparated`;
  const sees = (headers: typeof itself) => send(TABLES, endpoint({ readonly: 1 }, undefined, false), TABLES, AbortSignal.timeout(5_000), false, headers).then((answer) => answer.text(), () => "");
  const [all, its] = await Promise.all([sees(itself), sees(as(reader))]);
  reads = all !== "" && its === all ? as(reader) : itself;
  return reads !== itself;
}

/** Its name for what is wrong is at the end. */
const cut = (said: string) => (said.length > 800 ? `${said.slice(0, 760)}… ${/\([A-Z][A-Z0-9_]+\)\s*$/.exec(said)?.[0] ?? ""}` : said);
async function send(sql: string, target: string, body: string, signal?: AbortSignal, typed = false, headers = itself) {
  const response = await fetch(target, { method: "POST", headers, body, ...(signal && { signal }) }).catch((error: unknown) => Promise.reject(unanswered(error, sql)));
  if (!response.ok) {
    const text = await response.text();
    const exception = text.match(/"exception":\s*"([^"]*)"/)?.[1] ?? text;
    throw storeProblem(cut(exception.replace(/\s*\(version .*\)\s*$/, "")), sql.slice(0, 400), typed);
  }
  return response;
}

const isBusy = (error: unknown) => error instanceof ClickHouseError && error.problem === "busy";
/** Something else may fill the store too, such as a server that is stopping: ask again before giving up. */
export async function whenFree<T>(run: () => Promise<T>, tries: number, stop?: AbortSignal): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (attempt >= tries || stop?.aborted || !isBusy(error)) throw error;
      await Bun.sleep(Math.min(4_000, 200 * 2 ** attempt));
    }
  }
}

let room = roomFor(0);
/** The store takes 16 at once, see `deploy/clickhouse/vigie.xml`. What is left is for inserts and for its own work. */
const queue = new ReadQueue(room.places, 500, 30_000);
/** Asked once the store answers: a small one gets smaller questions, and fewer at a time. */
export async function fitTheStore() {
  // A store of somebody else may not let Vigie read this. It is then taken for a large one.
  const [said] = await query<{ limit: number }>("SELECT toUInt64(value) AS limit FROM system.server_settings WHERE name = 'max_server_memory_usage'").catch(() => []);
  room = roomFor(Number(said?.limit ?? 0));
  queue.places = room.places;
  return room;
}
export const readsNow = () => queue.state;
/** What the store may use of memory, in bytes. 0 when it did not say. */
export const storeLimit = () => room.limit;

type Answer<T> = { data: T[]; meta: { name: string; type: string }[]; statistics: { elapsed: number; rows_read: number; bytes_read: number }; exception?: string };

async function read<T>(written: string, settings: Record<string, string | number>, given: Params | undefined, seconds: number, typed: boolean): Promise<Answer<T>> {
  const { sql, params, settings: long } = withLongLists(written, given);
  const target = endpoint({ cancel_http_readonly_queries_on_client_close: 1, ...within(room, settings), ...long }, params);
  const asked = nowAsked();
  const asker = { id: asked?.id ?? "", own: nowReading() === "everything" && !asked, left: asked?.left };
  try {
    const text = await queue.run(`${target}\n${sql}`, asker, (stop) => {
      const signal = AbortSignal.any([stop, AbortSignal.timeout((seconds + 5) * 1000)]);
      return whenFree(async () => (await send(sql, target, sql, signal, typed, reads)).text(), 6, stop);
    });
    // Each reader gets rows of its own, since some change them.
    const answer = JSON.parse(text) as Answer<T>;
    // It can fail after it began to answer. It then says 200, with the rows it had: half an answer that looks whole.
    if (answer.exception) throw storeProblem(answer.exception, sql, typed);
    // The fields of an event have the names its app gave them.
    const maps = answer.meta.flatMap(({ name, type }) => (type.startsWith("Map(") ? [name as keyof T] : []));
    if (maps.length) for (const row of answer.data) for (const name of maps) ownNames(row[name] as Record<string, unknown>);
    return answer;
  } catch (error) {
    const problem = unanswered(error, sql);
    // The store was started again without that account.
    if (reads !== itself && /\(AUTHENTICATION_FAILED\)/.test(problem.raw)) {
      reads = itself;
      return read(written, settings, given, seconds, typed);
    }
    if (NOT_LATER.test(problem.raw) && !(AT_ONCE in settings)) return read(written, { ...settings, [AT_ONCE]: 0 }, given, seconds, typed);
    logProblem(problem);
    throw problem;
  }
}

/** The store remembers which parts of a table hold nothing for a condition, and forgets that the limit on the reader was part of it. */
const FORGETFUL = { use_query_condition_cache: 0 };
/** "The latest 200" reads what it is sorted by for all rows, and everything else for those 200. The store does this by itself up to 10. */
const LATER = { query_plan_max_limit_for_lazy_materialization: 10_000 };
/** While a new column is written into the parts that are there, the store trips over what it had left for later. Asked to read all at once, it answers. */
const NOT_LATER = /Block structure mismatch.*Lazy\(/s;
const AT_ONCE = "query_plan_optimize_lazy_materialization";
/** Reads only, whatever the text says. Its settings still come from here. */
const READS = { readonly: 2 };

/** Runs a statement that returns nothing. A busy store gets half a minute to free itself: a server that starts must not stop for that. */
export async function exec(sql: string, options: { withDatabase?: boolean; settings?: Record<string, string | number> } = {}) {
  await whenFree(() => send(sql, endpoint(options.settings ?? {}, undefined, options.withDatabase ?? true), sql), 12);
}

/**
 * What was written is on the disk, before Vigie calls it done in its own file, or deletes what it came from. By itself the store
 * leaves that to the system: a power cut in the half minute after would take the rows, and leave the note that they are there.
 */
export async function onTheDisk() {
  await exec("SYSTEM SYNC FILE CACHE").catch((error: unknown) => {
    // A store of somebody else may not let Vigie ask for this. Its owner looks after its disk.
    if (!(error instanceof ClickHouseError) || error.problem !== "refused") throw error;
  });
}

export type QueryOptions = {
  params?: Params;
  /** Hard time limit in seconds. */
  timeout?: number;
  maxRows?: number;
  /** For anything a person or an agent typed: it gets less, and cannot change the settings that limit it. */
  readonly?: boolean;
  /** More ClickHouse settings. The limits below win over them: a caller can ask for less, never for more. */
  settings?: Record<string, string | number>;
};

/** Written by Vigie itself. Whoever may not know who people are gets aliases from it. */
export async function query<T = Record<string, any>>(written: string, options: QueryOptions = {}): Promise<T[]> {
  const asked = onOwnColumns(written);
  const sql = withAliases(asked);
  const settings: Record<string, string | number> = {
    ...options.settings,
    ...(sql !== asked && ALIAS_SETTINGS),
    default_format: "JSON",
    output_format_json_quote_64bit_integers: 0,
    max_execution_time: options.timeout ?? 15,
    ...FORGETFUL,
    ...LATER,
    ...READS,
    ...limits(),
  };
  if (options.readonly) {
    settings.readonly = 1;
    settings.max_result_rows = options.maxRows ?? 10_000;
    settings.result_overflow_mode = "break";
    settings.max_rows_to_read = 50_000_000;
    settings.max_memory_usage = 300_000_000;
  }
  return (await read<T>(sql, settings, options.params, options.timeout ?? 15, Boolean(options.readonly) && sql === asked)).data;
}

/** With what it cost. SQL that a person typed goes as it is, for those who may see who people are. Anything else says `aliases`. */
export async function queryWithStats<T = Record<string, any>>(written: string, { aliases, ...options }: QueryOptions & { aliases?: true } = {}) {
  const asked = aliases ? onOwnColumns(written) : written;
  const sql = aliases ? withAliases(asked) : asked;
  const settings: Record<string, string | number> = {
    ...options.settings,
    ...(sql !== asked && ALIAS_SETTINGS),
    default_format: "JSON",
    output_format_json_quote_64bit_integers: 0,
    max_execution_time: options.timeout ?? 15,
    readonly: options.readonly ? 1 : 2,
    ...FORGETFUL,
    ...LATER,
    ...limits(),
    max_result_rows: options.maxRows ?? 10_000,
    max_rows_to_read: 50_000_000,
    max_memory_usage: 300_000_000,
    result_overflow_mode: "break",
  };
  // What the store says quotes the query, and one with aliases holds the key they are made with.
  return read<T>(sql, settings, options.params, options.timeout ?? 15, sql === asked && (options.readonly || !aliases));
}

/** A store that hangs must not hold rows in memory for ever. */
const INSERT_MS = 30_000;
/**
 * Inserts rows as JSONEachRow. `skipping` stores the rows it can read and returns how many it could not. Otherwise one of
 * those refuses them all. The same lines sent twice in a row of batches are stored once, and counted once by what sums them
 * up: see the step "each batch once".
 */
export async function insert(table: string, lines: string, { skipping = false }: { skipping?: boolean } = {}): Promise<number> {
  const sql = `INSERT INTO ${table} FORMAT JSONEachRow`;
  const once = { async_insert: 0, insert_deduplicate: 1, deduplicate_blocks_in_dependent_materialized_views: 1, insert_deduplication_token: Bun.hash(lines).toString(36) };
  const how: Record<string, string | number> = { ...once, ...(skipping && { input_format_allow_errors_ratio: 1, input_format_allow_errors_num: 1_000_000_000, input_format_parallel_parsing: 0, wait_end_of_query: 1 }) };
  const response = await send(sql, endpoint({ ...how, query: sql, date_time_input_format: "best_effort", input_format_skip_unknown_fields: 1 }), lines, AbortSignal.timeout(INSERT_MS));
  if (!skipping) return 0;
  const { read_rows: read = "0" } = JSON.parse(response.headers.get("x-clickhouse-summary") ?? "{}") as { read_rows?: string };
  // Each row is read again by each view that sums the table up, and the store counts them all.
  const [of] = await query<{ views: number }>("SELECT length(dependencies_table) AS views FROM system.tables WHERE database = currentDatabase() AND name = {table:String}", { params: { table } });
  return Math.max(0, lines.split("\n").filter(Boolean).length - Number(read) / (1 + (of?.views ?? 0)));
}

export async function ping() {
  try {
    const response = await fetch(`${url}/ping`, { signal: AbortSignal.timeout(2000) });
    return response.ok;
  } catch {
    return false;
  }
}
