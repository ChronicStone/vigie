import { query } from "../lib/clickhouse.ts";
import { ANY, mergeShapes, shapesBehind } from "../lib/pattern-merge.ts";
import { PATTERN, placesOf } from "./log-pattern.ts";
import { newReleases } from "./events.ts";
import { LEVEL, listsIn, logFilter, type LogQuery } from "./logs.ts";
import { bucketOf, bucketTimes, dt, scopeOf, scopeParams, where, type Scope } from "./http.ts";

/** What the logs page asks: the time, the words of the search, and what was ticked beside it. */
export type LogAsk = LogQuery;

export type LogVolume = { step: number; start: number; /** Those that failed are in it, and those to be seen. */ all: number[]; warns: number[]; errors: number[]; /** What was put out meanwhile. */ releases: { t: number; version: string }[]; lines: number; /** Nothing was ever received here. */ never: boolean };
const LOUD = `${LEVEL} IN ('error', 'fatal')`;
/** How many lines at each moment, under the same filters as the lines. */
export async function logVolume(input: LogAsk): Promise<LogVolume> {
  const scope = scopeOf(input);
  const { sql, params } = logFilter(input, scope, undefined, await listsIn(input, scope));
  const [rows, releases] = await Promise.all([
    query<{ t: number; n: number; warn: number; bad: number }>(`SELECT ${bucketOf("Timestamp")} AS t, count() AS n, countIf(${LEVEL} = 'warn') AS warn, countIf(${LOUD}) AS bad FROM logs WHERE ${sql} GROUP BY t`, { params }),
    newReleases({ env: input.env, from: input.from, to: input.to, services: input.services }),
  ]);
  const at = new Map(rows.map((row) => [row.t, row]));
  const times = bucketTimes(scope);
  const lines = rows.reduce((sum, { n }) => sum + n, 0);
  return {
    step: scope.bucket * 1000,
    start: times[0] ?? scope.from,
    all: times.map((t) => at.get(t)?.n ?? 0),
    warns: times.map((t) => at.get(t)?.warn ?? 0),
    errors: times.map((t) => at.get(t)?.bad ?? 0),
    releases,
    lines,
    never: lines === 0 && (await query("SELECT 1 AS one FROM logs WHERE Environment = {env:String} LIMIT 1", { params: { env: scope.env } })).length === 0,
  };
}

export type Facet = { value: string; lines: number };
export type LogFacets = Record<"levels" | "services" | "releases" | "routes", Facet[]>;
/** What can be ticked, and how many lines each would show. A list ignores its own ticks: with `error` on, `warn` still says how many it has. */
export async function logFacets(input: LogAsk): Promise<LogFacets> {
  const scope = scopeOf(input);
  const lists = await listsIn(input, scope);
  const each = async (column: string, field: string, most: number, over: Scope = scope) => {
    const { sql, params } = logFilter(input, over, field, lists);
    return query<Facet>(`SELECT ${column} AS value, count() AS lines FROM logs WHERE ${sql} AND value != '' GROUP BY value ORDER BY lines DESC, value LIMIT ${most}`, { params });
  };
  const [levels, services, releases, routes] = await Promise.all([
    each(`if(${LOUD}, 'error', ${LEVEL})`, "level", 8),
    each("ServiceName", "service", 24, { ...scope, services: [] }),
    each("ServiceVersion", "version", 8),
    each("Route", "route", 10),
  ]);
  return { levels, services, releases, routes };
}

export type LogPattern = {
  level: string; pattern: string; lines: number;
  /** How many in each part of the period, from its start. */ curve: number[];
  /** When it first came, if the day before had none. */ since: number | null;
  /** The release that brought it, when no other one ever wrote it. */ release: string | null;
  /** How many the same hours of the day before had. null: nothing was received then. */ before: number | null;
};
export type LogPatterns = { rows: LogPattern[]; /** One line in how many was read, for a store too large to read whole. */ sampled: number };
const PARTS = 28;
/** Beyond this many lines, one in n is read: shapes that come often are what this is about. */
const READ = 3_000_000;
const DAY = 86_400_000;
const SHAPES = 3000;
const SHOWN = 300;

type Raw = { level: string; pattern: string; lines: number; curve: number[]; first: number; releases: string[] };
const joined = (rows: readonly Raw[], pattern: string): Raw => ({
  level: rows[0]!.level,
  pattern,
  lines: rows.reduce((sum, { lines }) => sum + lines, 0),
  curve: rows[0]!.curve.map((_, i) => rows.reduce((sum, { curve }) => sum + curve[i]!, 0)),
  first: Math.min(...rows.map(({ first }) => first)),
  releases: [...new Set(rows.flatMap(({ releases }) => releases))],
});

/** The lines by shape: what is logged, how often, what is new and what comes far more than the day before. */
export async function logPatterns(input: LogAsk): Promise<LogPatterns> {
  const scope = scopeOf(input);
  const { sql, params } = logFilter({ ...input, pattern: undefined }, scope, undefined, await listsIn(input, scope));
  const [{ n } = { n: 0 }] = await query<{ n: number }>(`SELECT count() AS n FROM logs WHERE ${sql}`, { params });
  const sampled = Math.max(1, Math.ceil(n / READ));
  const some = sampled > 1 ? ` AND cityHash64(EventId) % ${sampled} = 0` : "";
  const part = `least(${PARTS - 1}, intDiv((toUnixTimestamp64Milli(toDateTime64(Timestamp, 3)) - {start:Int64}) * ${PARTS}, {length:Int64}))`;
  const found = await query<Raw>(
    `SELECT if(${LOUD}, 'error', ${LEVEL}) AS level, ${PATTERN} AS pattern, count() AS lines, sumForEach(arrayMap(i -> toUInt32(i = ${part}), range(${PARTS}))) AS curve, toUnixTimestamp64Milli(toDateTime64(min(Timestamp), 3)) AS first, groupUniqArray(3)(ServiceVersion) AS releases
     FROM logs WHERE ${sql}${some} GROUP BY level, pattern ORDER BY level = 'error' DESC, lines DESC LIMIT ${SHAPES}`,
    { params: { ...params, start: scope.from, length: Math.max(1, scope.to - scope.from) } },
  );
  const rows = mergeShapes(found, joined).toSorted((a, b) => Number(b.level === "error") - Number(a.level === "error") || b.lines - a.lines).slice(0, SHOWN);
  const past = await dayBefore(scope, rows.map(({ pattern }) => pattern), some);
  // What was there from the start of the period may be older than it.
  const early = scope.from + (scope.to - scope.from) * 0.04;
  return {
    sampled,
    rows: rows.map(({ first, lines, curve, releases, ...row }) => {
      const known = past?.shapes.get(row.pattern);
      const since = past && !known && first > early && sampled === 1 ? first : null;
      return { ...row, lines: lines * sampled, curve: curve.map((one) => one * sampled), since, release: since && releases.length === 1 && releases[0] && !past!.releases.has(releases[0]) ? releases[0] : null, before: past && (known?.same ?? 0) * sampled };
    }),
  };
}

/** What the day before had of these shapes, in the same hours and in all. null: nothing was received then, so nothing can be called new. */
async function dayBefore(scope: Scope, patterns: string[], some: string) {
  if (!patterns.length) return null;
  const length = scope.to - scope.from;
  const back = Math.max(DAY, length);
  const past = { ...scope, from: scope.from - back, to: scope.from };
  // Which of the merged shapes a line has, or its own.
  const merged = patterns.filter((pattern) => pattern.includes(ANY));
  const named = merged.length ? `multiIf(${merged.map((_, i) => `match(shape, {b${i}:String}), {m${i}:String}`).join(", ")}, shape)` : "shape";
  const behind = Object.fromEntries(merged.flatMap((pattern, i) => [[`b${i}`, shapesBehind(pattern)], [`m${i}`, pattern]]));
  const [rows, releases] = await Promise.all([
    query<{ pattern: string; same: number }>(
      `SELECT ${named} AS pattern, sum(same) AS same FROM (SELECT ${PATTERN} AS shape, countIf(Timestamp <= toDateTime64({until:String}, 3)) AS same FROM logs WHERE ${where(past)}${some} GROUP BY shape) WHERE pattern IN {patterns:Array(String)} GROUP BY pattern`,
      { params: { ...scopeParams(past), until: dt(past.from + length), patterns, ...behind } },
    ),
    query<{ version: string }>(`SELECT DISTINCT ServiceVersion AS version FROM logs WHERE ${where(past)}`, { params: scopeParams(past) }),
  ]);
  if (!releases.length) return null;
  return { shapes: new Map(rows.map((row) => [row.pattern, row])), releases: new Set(releases.map(({ version }) => version)) };
}

export type Blank = {
  /** What stands there in the shape: `n`, `email`, or the name the app gave it. */ word: string;
  /** How many different values it had. */ different: number;
  /** The most frequent ones, with how long the work of their lines took. */ values: { value: string; lines: number; p90: number | null }[];
  /** For a number that is seldom the same twice. */ range: { least: number; middle: number; most: number } | null;
};
const SAMPLE = 50_000;
const MOST = 12;
/** What was behind each blank of a shape: "attempt <n>" was 3 in 900 lines and 4 in 12. */
export async function logBlanks(input: LogAsk & { pattern: string }): Promise<{ lines: number; read: number; blanks: Blank[] }> {
  const scope = scopeOf(input);
  const { sql, params } = logFilter(input, scope, undefined, await listsIn(input, scope));
  const { places, reads } = placesOf(input.pattern);
  const [{ n } = { n: 0 }] = await query<{ n: number }>(`SELECT count() AS n FROM logs WHERE ${sql}`, { params });
  if (!places.length || !n) return { lines: n, read: 0, blanks: [] };
  const held = reads ? "extractGroups(Body, {reads:String})" : `[${places.map(({ column }) => column).join(", ")}]`;
  const every = n > SAMPLE ? ` AND cityHash64(EventId) % ${Math.ceil(n / SAMPLE)} = 0` : "";
  const rows = await query<{ place: number; value: string; lines: number; p90: number; timed: number; different: number; least: number | null; middle: number | null; most: number | null }>(
    `SELECT place, value, count() AS lines, quantileTDigestIf(0.9)(took, took > 0) AS p90, countIf(took > 0) AS timed, count() OVER (PARTITION BY place) AS different,
       min(toFloat64OrNull(extract(value, '^[0-9]+(?:[.][0-9]+)?'))) OVER (PARTITION BY place) AS least, max(toFloat64OrNull(extract(value, '^[0-9]+(?:[.][0-9]+)?'))) OVER (PARTITION BY place) AS most,
       quantileExactWeighted(0.5)(toFloat64OrZero(extract(value, '^[0-9]+(?:[.][0-9]+)?')), lines) OVER (PARTITION BY place) AS middle
     FROM (SELECT DurationMs AS took, ${held} AS held FROM logs WHERE ${sql}${every}) ARRAY JOIN held AS value, arrayEnumerate(held) AS place
     GROUP BY place, value ORDER BY place, lines DESC, value LIMIT ${MOST} BY place`,
    { params: { ...params, ...(reads && { reads }) } },
  );
  const by = Map.groupBy(rows, ({ place }) => place);
  return {
    lines: n,
    read: Math.min(n, SAMPLE),
    blanks: places.map(({ word }, i) => {
      const values = by.get(i + 1) ?? [];
      const [first] = values;
      const counted = ["n", "ms", "s"].includes(word) && first && first.different > MOST && first.least !== null;
      return { word, different: first?.different ?? 0, values: values.map(({ value, lines, p90, timed }) => ({ value: value.slice(0, 200), lines, p90: timed ? p90 : null })), range: counted ? { least: first.least!, middle: first.middle!, most: first.most! } : null };
    }),
  };
}
