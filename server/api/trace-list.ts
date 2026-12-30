import { ownNames } from "../lib/own-names.ts";
import { setApart, type Apart as SetApart } from "../answers/set-apart.ts";
import { linesOf } from "../definitions/known.ts";
import { accountName, loadPeople, personName } from "../lib/appdb.ts";
import { query, type Params } from "../lib/clickhouse.ts";
import { HELD_ROUTES, LIVE_SPANS } from "../lib/live.ts";
import { dt, scopeOf, scopeParams, where, type Scope, type ScopeInput } from "./http.ts";
import { ENTRY, FAILED, KIND, slowestOf, traceSearch, WHY } from "./trace-search.ts";

/** A part of the picture: between two moments, between two lengths in ms. */
export type TraceBox = { from: number; to: number; least: number; most: number };
/** What began it: a call to the app, or a job. Neither, for a page that loads or a command: those are in the list of all. */
export type TraceIs = "request" | "job";
const IS: Record<TraceIs, string> = { request: "SpanAttributes['http.request.method'] != '' AND TaskKind = ''", job: "TaskKind != ''" };
export type TraceAsk = ScopeInput & { q?: string; /** Only those that failed. */ failed?: boolean; is?: TraceIs };

const MOST_NAMED = 1000;
/** Leaves out the connections kept open on purpose. They are few, and looked for once: the list is read more than once. */
async function withoutLive(scope: Scope): Promise<Narrowed | undefined> {
  const params = scopeParams(scope);
  const kept = (await query<{ route: string }>(HELD_ROUTES(where(scope)), { params })).map(({ route }) => route);
  const live = LIVE_SPANS(where(scope), kept.length ? "{kept:Array(String)}" : undefined);
  const rows = await query<{ took: string }>(`SELECT toString(Duration) AS took FROM (${live}) LIMIT ${MOST_NAMED}`, { params: { ...params, kept } });
  return rows.length ? { sql: `Duration NOT IN (${rows.length < MOST_NAMED ? rows.map(({ took }) => took).join() : live})`, params: { kept } } : undefined;
}
type Narrowed = { sql: string; params: Params };

/** The spans that began a trace, among those asked for. */
function asked(ask: TraceAsk, scope: Scope, box?: TraceBox, live?: Narrowed) {
  const over = box ? { ...scope, from: Math.max(scope.from, box.from), to: Math.min(scope.to, box.to) } : scope;
  const search = traceSearch(ask.q ?? "", scope);
  const parts = [where(over), ENTRY, search.sql, ask.is ? IS[ask.is] : "", ask.failed ? FAILED : "", box ? "Duration BETWEEN {least:Float64} * 1e6 AND {most:Float64} * 1e6" : "", live?.sql].filter(Boolean);
  // To ask about what is inside a trace is by far the longest part, and must be asked once.
  return { sql: parts.join(" AND "), costly: search.sql.includes("(SELECT"), params: { ...scopeParams(over), ...search.params, ...live?.params, ...(box && { least: box.least, most: box.most }) } as Params };
}
type Asked = ReturnType<typeof asked>;

// The first span of a trace has no parent. One whose caller is not ours to see begins where we first see it.
const FIRST = "ORDER BY ParentSpanId != '', Timestamp LIMIT 1 BY TraceId";
/** One row for each trace: what began it. Alias names must not hide a column the filters read. */
const begun = ({ sql }: Asked, select: string, more = "") => `SELECT ${select} FROM spans WHERE ${sql} ${more} ${FIRST}`;

/** Above this many, sorting them to keep one for each trace is more than a small store can hold. */
const SORTED = 200_000;
/** The same rows for a sum over any number of traces. There, the rare trace with two first spans counts for two. */
async function begunForSum(one: Asked, select: string) {
  if (one.costly) return begun(one, select);
  const [all] = await query<{ n: number }>(`SELECT count() AS n FROM spans WHERE ${one.sql}`, { params: one.params });
  if ((all?.n ?? 0) <= SORTED) return begun(one, select);
  const TRACE = "cityHash64(TraceId)";
  const called = `SELECT ${TRACE} FROM spans WHERE ${one.sql} AND ParentSpanId != ''`;
  return `SELECT ${select} FROM spans WHERE ${one.sql} AND (ParentSpanId = '' OR ${TRACE} NOT IN (SELECT ${TRACE} FROM spans WHERE ${one.sql} AND ParentSpanId = '' AND ${TRACE} IN (${called})))`;
}

/** What traces are put in order by. Every order reads as text of one length. */
const ORDERS = { newest: ["toUnixTimestamp64Nano(Timestamp)", "DESC"], longest: ["Duration", "DESC"], any: ["cityHash64(TraceId)", "ASC"] } as const;
/**
 * The first traces in an order, without putting them all in order: the spans that come first are looked at alone, and
 * what they say is sure down to the last of them. Only when that was not enough does it look at more.
 */
async function firstTraces<T extends { id: string }>(one: Asked, order: keyof typeof ORDERS, select: string, { offset = 0, limit }: { offset?: number; limit: number }): Promise<T[]> {
  const [value, way] = ORDERS[order];
  const place = `leftPad(toString(${value}), 20, '0')`;
  if (one.costly) return (await query<T & { place: string }>(`SELECT * FROM (${begun(one, `${select}, ${place} AS place`)}) ORDER BY place ${way}, id LIMIT ${limit} OFFSET ${offset}`, { params: one.params })).map(({ place: _, ...row }) => row as unknown as T);
  for (let look = (offset + limit) * 2 + 20; ; look *= 5) {
    const first = `SELECT TraceId, Timestamp, ${place} AS place FROM spans WHERE ${one.sql} ORDER BY ${value} ${way} LIMIT ${look}`;
    const [end] = await query<{ n: number; last: string; from: string }>(`SELECT count() AS n, ${way === "ASC" ? "max" : "min"}(place) AS last, toString(min(Timestamp)) AS from FROM (${first})`, { params: one.params });
    if (!end?.n) return [];
    // What called a span began before it. A quarter of a day is longer than the calls that wait for one another.
    const since = order === "newest" ? "AND Timestamp >= toDateTime64({since:String}, 9) - INTERVAL 6 HOUR" : "";
    const rows = await query<T & { place: string }>(begun(one, `${select}, ${place} AS place`, `${since} AND TraceId IN (SELECT TraceId FROM (${first}))`), { params: { ...one.params, since: end.from } });
    const whole = end.n < look;
    const sure = whole ? rows : rows.filter(({ place: at }) => (way === "ASC" ? at < end.last : at > end.last));
    if (!whole && sure.length < offset + limit) continue;
    const sign = way === "ASC" ? 1 : -1;
    return sure.toSorted((a, b) => (a.place < b.place ? -sign : a.place > b.place ? sign : a.id < b.id ? -1 : 1)).slice(offset, offset + limit).map(({ place: _, ...row }) => row as unknown as T);
  }
}

const ACROSS = 480;
/** Rows of the picture for each tenfold of time. */
const TENFOLD = 36;
/** Some traces in figures. `refused`: answered 4xx, which is not a failure of the app. The lengths are in ms. */
export type TraceSum = { traces: number; failed: number; refused: number; p50: number; p95: number };
export type TraceField = {
  /** How many moments and how many heights for a tenfold the numbers below count in. */
  across: number;
  tenfold: number;
  /** Where there is at least one trace, by what they are: its moment, its height, how many, how many of them failed, how many were refused. */
  cells: Record<TraceIs | "other", [x: number, y: number, traces: number, failed: number, refused: number][]>;
  sums: Record<TraceIs | "all", TraceSum>;
  never: boolean;
};
/** Every trace of the period by when it began and how long it took, as a picture: a million of them weigh what a thousand do. */
export async function traceField(ask: TraceAsk): Promise<TraceField> {
  const scope = scopeOf(ask);
  const one = asked(ask, scope);
  const sql = await begunForSum(one, `intDiv((toUnixTimestamp64Milli(toDateTime64(Timestamp, 3)) - {start:Int64}) * ${ACROSS}, {length:Int64}) AS x, toInt32(floor(log10(greatest(toFloat64(Duration), 1e4) / 1e6) * ${TENFOLD})) AS y, multiIf(${IS.job}, 'job', ${IS.request}, 'request', 'other') AS is, ${FAILED} AS bad, NOT bad AND HttpStatus BETWEEN 400 AND 499 AS turned, Duration AS ms`);
  const params = { ...one.params, start: scope.from, length: Math.max(1, scope.to - scope.from) };
  const [rows, usual] = await Promise.all([
    query<{ is: TraceIs | "other"; x: number; y: number; n: number; bad: number; turned: number }>(`SELECT is, x, y, count() AS n, countIf(bad) AS bad, countIf(turned) AS turned FROM (${sql}) GROUP BY is, x, y`, { params }),
    query<{ is: TraceIs | "other" | ""; p50: number; p95: number }>(`SELECT is, quantileTDigest(0.5)(ms) / 1e6 AS p50, quantileTDigest(0.95)(ms) / 1e6 AS p95 FROM (${sql}) GROUP BY is WITH ROLLUP`, { params }),
  ]);
  const cells: TraceField["cells"] = { request: [], job: [], other: [] };
  for (const { is, x, y, n, bad, turned } of rows) cells[is].push([x, y, n, bad, turned]);
  const sumOf = (some: TraceField["cells"]["job"], is: string): TraceSum => {
    const { p50 = 0, p95 = 0 } = (some.length > 0 && usual.find((row) => row.is === is)) || {};
    const [traces, failed, refused] = [2, 3, 4].map((nth) => some.reduce((sum, cell) => sum + cell[nth]!, 0)) as [number, number, number];
    return { traces, failed, refused, p50, p95 };
  };
  const all = sumOf(Object.values(cells).flat(), "");
  return {
    across: ACROSS, tenfold: TENFOLD, cells, sums: { all, request: sumOf(cells.request, "request"), job: sumOf(cells.job, "job") },
    never: all.traces === 0 && (await query("SELECT 1 AS one FROM spans WHERE Environment = {env:String} LIMIT 1", { params: { env: scope.env } })).length === 0,
  };
}

type Begun = { id: string; t: number; duration: number; name: string; route: string; path: string; method: string; task: string; service: string; host: string; release: string; account: string; bad: number };
const ROW = `TraceId AS id, toUnixTimestamp64Milli(toDateTime64(Timestamp, 3)) AS t, Duration / 1e6 AS duration, SpanName AS name, HttpRoute AS route, SpanAttributes['url.path'] AS path, SpanAttributes['http.request.method'] AS method, TaskKind AS task, ServiceName AS service, InstanceId AS host, ServiceVersion AS release, AccountId AS account, ${FAILED} AS bad`;
export type TraceKind = "code" | "database" | "provider" | "model" | "cache";
export type TraceLine = {
  id: string; t: number; duration: number; /** "GET" and "/v1/cart", or a job: no method. */ method: string; name: string; job: boolean;
  bad: boolean; /** "402 card_declined" */ why: string; customer: { id: string; name: string } | null; service: string; host: string; release: string;
  /** What took the time, in the order it first came. Together they are one. */
  parts: [kind: TraceKind, share: number][];
  /** How many steps it has, itself among them. */
  spans: number;
  /** What it was about, as the team says it. */
  says?: string;
};
/** The method has a column of its own: a name that begins with it says the rest. */
const nameOf = ({ route, method, name, path }: Begun) => route || (method && name === method && path) || (method && name.startsWith(`${method} `) ? name.slice(method.length + 1) : name.replace(/^task /, ""));
const lineOf = (row: Begun, why: string, { spent, spans }: Inside, says: string): TraceLine => ({
  ...(says && { says }),
  id: row.id, t: row.t, duration: row.duration, method: row.method, name: nameOf(row), job: Boolean(row.task), bad: Boolean(row.bad), why: row.bad ? why : "",
  customer: row.account ? { id: row.account, name: accountName(row.account) || row.account } : null, service: row.service, host: row.host, release: row.release, parts: partsOf(row.duration, spent), spans,
});

type Spent = { id: string; kind: TraceKind; ms: number; at: number };
type Inside = { spent: Spent[]; spans: number };
/** What the steps took, and what is left for the code around them. Steps that ran together share the time there was. */
export function partsOf(duration: number, spent: readonly Omit<Spent, "id">[]): TraceLine["parts"] {
  const inside = spent.filter(({ ms }) => ms > 0).toSorted((a, b) => a.at - b.at);
  const sum = inside.reduce((all, { ms }) => all + ms, 0);
  const own = Math.max(0, duration - sum);
  const whole = own + sum;
  if (whole <= 0) return [["code", 1]];
  return [...(own > 0 ? [["code", own / whole] as const] : []), ...inside.map(({ kind, ms }) => [kind, ms / whole] as const)].map(([kind, share]) => [kind, share]);
}

/** The traces themselves, a page at a time. */
export async function traceLines(ask: TraceAsk & { box?: TraceBox; slowest?: boolean; offset?: number; limit?: number }) {
  const scope = scopeOf(ask);
  const limit = Math.min(ask.limit ?? 100, 200);
  // A connection kept open on purpose is as long as the page it serves, and not slow. Whoever searches or draws a box asks for all there is.
  const onlySlow = Boolean(ask.slowest && !ask.q?.trim() && !ask.box);
  const rows = await firstTraces<Begun>(asked(ask, scope, ask.box, onlySlow ? await withoutLive(scope) : undefined), ask.slowest ? "longest" : "newest", ROW, { offset: Math.max(0, Math.floor(ask.offset ?? 0)), limit });
  const moment = { env: scope.env, from: scope.from, to: Date.now() };
  const [facts, lines] = await Promise.all([factsOf(rows, scope), linesOf("request", rows.filter(({ route }) => route).map(({ id, method, route }) => ({ id, names: [`${method} ${route}`, route] })), moment), loadPeople()]);
  return { rows: rows.map((row) => lineOf({ ...row, account: row.account || (facts.account.get(row.id) ?? "") }, facts.why.get(row.id) ?? "", facts.inside.get(row.id) ?? { spent: [], spans: 1 }, lines.get(row.id)?.says ?? "")), next: rows.length === limit ? (ask.offset ?? 0) + limit : null };
}

/** Why those traces failed, where their time went, and whose they are when only their logs say it, as for a job. */
async function factsOf(rows: readonly Begun[], scope: Scope) {
  if (!rows.length) return { why: new Map<string, string>(), inside: new Map<string, Inside>(), account: new Map<string, string>() };
  const params = { env: scope.env, from: dt(Math.min(...rows.map(({ t }) => t)) - 1000), to: dt(Math.max(...rows.map(({ t, duration }) => t + duration)) + 60_000), ids: rows.map(({ id }) => id) };
  const mine = "Timestamp >= toDateTime64({from:String}, 3) AND Timestamp <= toDateTime64({to:String}, 3) AND Environment = {env:String} AND TraceId IN {ids:Array(String)}";
  const orphans = rows.filter(({ account }) => !account).map(({ id }) => id);
  const [spent, why, accounts] = await Promise.all([
    query<Spent & { spans: number }>(`SELECT TraceId AS id, ${KIND} AS kind, count() AS spans, sum(Duration) / 1e6 AS ms, toUnixTimestamp64Micro(toDateTime64(min(Timestamp), 6)) AS at FROM spans WHERE ${mine} GROUP BY id, kind`, { params }),
    rows.some(({ bad }) => bad) ? query<{ id: string; why: string }>(`SELECT TraceId AS id, ${WHY} AS why FROM spans WHERE ${mine} GROUP BY id HAVING why != ''`, { params: { ...params, ids: rows.filter(({ bad }) => bad).map(({ id }) => id) } }) : [],
    orphans.length ? query<{ id: string; account: string }>(`SELECT TraceId AS id, any(AccountId) AS account FROM logs WHERE ${mine} AND AccountId != '' GROUP BY id`, { params: { ...params, ids: orphans } }) : [],
  ]);
  return { account: new Map(accounts.map((one) => [one.id, one.account])), why: new Map(why.map((one) => [one.id, one.why])), inside: new Map([...Map.groupBy(spent, ({ id }) => id)].map(([id, kinds]): [string, Inside] => [id, { spent: kinds.filter(({ kind }) => kind !== "code"), spans: kinds.reduce((sum, { spans }) => sum + spans, 0) }])) };
}

/** The trace a dot stands for: the nearest one in that part of the picture. */
export async function traceNear(ask: TraceAsk & { box: TraceBox }) {
  const scope = scopeOf(ask);
  const one = asked(ask, scope, ask.box);
  const sql = begun(one, `TraceId AS id, toUnixTimestamp64Milli(toDateTime64(Timestamp, 3)) AS t, Duration / 1e6 AS duration, abs(toUnixTimestamp64Milli(toDateTime64(Timestamp, 3)) - {midst:Float64}) / {wide:Float64} + abs(log10(greatest(toFloat64(Duration), 1) / 1e6) - {level:Float64}) / {high:Float64} AS away`);
  const { from, to, least, most } = ask.box;
  const [found] = await query<{ id: string; t: number; duration: number }>(`SELECT id, t, duration FROM (${sql}) ORDER BY away LIMIT 1`, { params: { ...one.params, midst: (from + to) / 2, wide: Math.max(1, to - from), level: Math.log10(Math.sqrt(Math.max(0.01, least) * most)), high: Math.max(0.001, Math.log10(most / Math.max(0.01, least))) } });
  return found ?? null;
}

/** `value` of a number is where it starts or ends: ">=40". `said` is what to read, when the value is an id. */
export type Apart = SetApart & { label: string; said: string };
export type TraceApart = { traces: number; middle: number; apart: Apart[] };
/** Enough to tell what sets them apart: one in fifty shows. */
const SAMPLE = 2000;
const LABELS: Record<string, string> = ownNames({ error: "Cause", slowest: "Slowest", route: "Route", job: "Job", host: "Host", release: "Release", service: "Service", customer: "Customer", person: "Person", status: "Status", "task.attempt": "Try" });
/** Told by another line, or of one trace alone. */
const KNOWN = ["http.request.method", "http.route", "http.response.status_code", "http.status_code", "task.kind", "task.id", "task.key", "workspace.accountId", "user.id", "url.full", "url.path", "http.target", "durationMs", "duration_ms", "duration"];

/** What the traces in a box have that the others of the same moments do not. */
export async function traceApart(ask: TraceAsk & { box: TraceBox }): Promise<TraceApart> {
  const scope = scopeOf(ask);
  const { box } = ask;
  const pick = `${ROW}, UserId AS person, HttpStatus AS status, toString(mapFilter((k, v) -> NOT has({known:Array(String)}, k) AND length(v) < 80, SpanAttributes)) AS rest`;
  type Picked = Begun & { person: string; status: number; rest: string };
  const some = async (one: Asked) => {
    const [[all], rows] = await Promise.all([
      begunForSum(one, "Duration").then((sql) => query<{ n: number; ms: number }>(`SELECT count() AS n, ifNotFinite(quantile(0.5)(Duration), 0) / 1e6 AS ms FROM (${sql})`, { params: one.params })),
      firstTraces<Picked>({ ...one, params: { ...one.params, known: KNOWN } }, "any", pick, { limit: SAMPLE }),
    ]);
    return { n: all?.n ?? 0, ms: all?.ms ?? 0, rows };
  };
  const within = asked(ask, scope, box);
  const around = asked(ask, { ...scope, from: Math.max(scope.from, box.from), to: Math.min(scope.to, box.to) });
  const beside = { ...around, sql: `${around.sql} AND NOT (Duration BETWEEN {least:Float64} * 1e6 AND {most:Float64} * 1e6)`, params: { ...around.params, least: box.least, most: box.most } };
  const [inside, others] = await Promise.all([some(within), some(beside), loadPeople()]);
  if (!inside.rows.length) return { traces: 0, middle: 0, apart: [] };

  const every = [...inside.rows, ...others.rows];
  const span = `Timestamp >= toDateTime64({from:String}, 3) AND Timestamp <= toDateTime64({to:String}, 3) AND Environment = {env:String} AND TraceId IN {ids:Array(String)}`;
  const params = { env: scope.env, from: dt(Math.min(...every.map(({ t }) => t)) - 1000), to: dt(Math.max(...every.map(({ t, duration }) => t + duration)) + 60_000), ids: every.map(({ id }) => id) };
  const [slow, why] = await Promise.all([
    query<{ TraceId: string; step: string; ms: number; all: number }>(slowestOf(span), { params }),
    query<{ id: string; why: string }>(`SELECT TraceId AS id, ${WHY} AS why FROM spans WHERE ${span} GROUP BY id HAVING why != ''`, { params }),
  ]);
  const steps = new Map(slow.map((one) => [one.TraceId, one]));
  const causes = new Map(why.map((one) => [one.id, one.why]));
  const traits = (row: Picked) => {
    const step = steps.get(row.id);
    const all: [string, string][] = [
      ["error", row.bad ? (causes.get(row.id) ?? "") : ""],
      // Only when it took more than the work around it.
      ["slowest", step && step.ms / 1e6 > row.duration - step.all / 1e6 ? step.step : ""],
      ["route", row.route], ["job", row.task], ["status", row.status ? String(row.status) : ""], ["host", row.host], ["release", row.release], ["service", row.service], ["customer", row.account], ["person", row.person],
      ...attributesOf(row.rest),
    ];
    // A first attempt is no news.
    return all.filter(([field, value]) => value && !(field === "task.attempt" && value === "1"));
  };
  const apart = setApart(inside.rows.map(traits), others.rows.map(traits)).map((one): Apart => ({ ...one, label: LABELS[one.field] ?? one.field, said: (one.field === "customer" && accountName(one.value)) || (one.field === "person" && personName(one.value)) || one.value }));
  // A service says less than its job, its route or its host, when one of them covers it.
  const told = (one: Apart) => one.field === "service" && apart.some(({ field, inside }) => ["job", "route", "host"].includes(field) && inside > one.inside * 0.9);
  return { traces: inside.n, middle: inside.ms, apart: apart.filter((one) => !told(one)) };
}
/** The store writes a map as {'plan':'pro','flag.new_cart':'on'}. */
const attributesOf = (map: string): [string, string][] => [...map.matchAll(/'((?:[^'\\]|\\.)*)':'((?:[^'\\]|\\.)*)'/g)].map(([, key, value]) => [key!, value!.replaceAll("\\'", "'")]);
